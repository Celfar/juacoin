// La cadena. Guarda todos los bloques que conoce (incluyendo ramas laterales),
// mantiene como "activa" la de mayor trabajo acumulado y reconstruye el conjunto
// UTXO reproduciendo esa cadena desde el genesis. Si llega un bloque de otra
// rama con mas trabajo, revalida toda la rama nueva antes de cambiar de punta
// (reorg). Un bloque que no valida se descarta y la punta no se mueve.

import {
  buildGenesis, blockHash, validateBlockShape,
} from './block.js';
import {
  isCoinbase, totalOut, outputValue, addressOfInput, txid as txidOf,
} from './transaction.js';
import { workForBits, nextBits } from './pow.js';
import {
  INITIAL_BITS, RETARGET_INTERVAL, BLOCK_TIME_TARGET,
  COINBASE_MATURITY, blockReward,
} from '../shared/constants.js';

function utxoKey(txid, vout) {
  return txid + ':' + vout;
}

export class Blockchain {
  constructor() {
    this.blocks = new Map();   // hash -> { block, hash, height, cumWork, parentHash }
    this.orphans = new Map();  // parentHashFaltante -> [block, ...]
    this.utxo = new Map();     // "txid:vout" -> { value, address, coinbase, height }
    this.tipHash = null;
    this.active = [];          // hashes de genesis..tip

    const genesis = buildGenesis();
    const gHash = blockHash(genesis);
    const shapeErr = validateBlockShape(genesis, { isGenesis: true });
    if (shapeErr) throw new Error('genesis invalido: ' + shapeErr);
    this.blocks.set(gHash, {
      block: genesis, hash: gHash, height: 0,
      cumWork: workForBits(genesis.header.bits), parentHash: null,
    });
    this.tipHash = gHash;
    this.active = [gHash];
    this._rebuildUTXOFromActive();
  }

  height() { return this.active.length - 1; }
  tipRecord() { return this.blocks.get(this.tipHash); }
  hasBlock(hash) { return this.blocks.has(hash); }

  getRecord(hashOrHeight) {
    if (typeof hashOrHeight === 'number') {
      const h = this.active[hashOrHeight];
      return h ? this.blocks.get(h) : null;
    }
    return this.blocks.get(hashOrHeight) || null;
  }

  // Camino desde un bloque hacia el genesis (array de records, punta primero).
  _ancestry(hash) {
    const out = [];
    let cur = this.blocks.get(hash);
    while (cur) {
      out.push(cur);
      if (!cur.parentHash) break;
      cur = this.blocks.get(cur.parentHash);
    }
    return out;
  }

  _ancestorAtHeight(fromHash, targetHeight) {
    let cur = this.blocks.get(fromHash);
    while (cur && cur.height > targetHeight) cur = this.blocks.get(cur.parentHash);
    return cur && cur.height === targetHeight ? cur : null;
  }

  // Dificultad que le corresponde al hijo de `parentRecord`.
  expectedBitsForChildOf(parentRecord) {
    const newHeight = parentRecord.height + 1;
    if (newHeight % RETARGET_INTERVAL !== 0) return parentRecord.block.header.bits;
    const ancestor = this._ancestorAtHeight(parentRecord.hash, newHeight - RETARGET_INTERVAL);
    if (!ancestor) return parentRecord.block.header.bits;
    const timespan = parentRecord.block.header.timestamp - ancestor.block.header.timestamp;
    return nextBits(parentRecord.block.header.bits, timespan || BLOCK_TIME_TARGET);
  }

  // Reproduce una lista de hashes (genesis..punta) validando cada tx y armando
  // el UTXO. Devuelve { ok, utxo, error }.
  _replay(chainHashes) {
    const utxo = new Map();
    // Genesis
    const genesis = this.blocks.get(chainHashes[0]).block;
    genesis.txs.forEach((tx, i) => {
      const id = txidOf(tx);
      tx.outputs.forEach((o, vout) => {
        utxo.set(utxoKey(id, vout), {
          value: outputValue(o), address: o.address, coinbase: i === 0, height: 0,
        });
      });
    });

    for (let hi = 1; hi < chainHashes.length; hi++) {
      const rec = this.blocks.get(chainHashes[hi]);
      const block = rec.block;
      const height = rec.height;
      let fees = 0n;

      for (let ti = 0; ti < block.txs.length; ti++) {
        const tx = block.txs[ti];
        const id = txidOf(tx);

        if (ti === 0) {
          if (!isCoinbase(tx)) return { ok: false, error: `bloque ${height}: primera tx no es coinbase` };
          if (!tx.inputs[0].coinbase.startsWith(height + ':')) {
            return { ok: false, error: `bloque ${height}: coinbase sin la altura correcta` };
          }
          continue; // el monto de la coinbase se chequea al final, con los fees
        }

        let inSum = 0n;
        for (const inp of tx.inputs) {
          const key = utxoKey(inp.txid, inp.vout);
          const u = utxo.get(key);
          if (!u) return { ok: false, error: `bloque ${height}: gasta una salida inexistente o ya gastada (${key})` };
          if (u.coinbase && height - u.height < COINBASE_MATURITY) {
            return { ok: false, error: `bloque ${height}: coinbase inmadura (${key})` };
          }
          if (addressOfInput(inp) !== u.address) {
            return { ok: false, error: `bloque ${height}: la firma no corresponde al dueno de ${key}` };
          }
          inSum += u.value;
          utxo.delete(key);
        }
        const outSum = totalOut(tx);
        if (outSum > inSum) return { ok: false, error: `bloque ${height}: tx gasta mas de lo que tiene` };
        fees += inSum - outSum;

        tx.outputs.forEach((o, vout) => {
          utxo.set(utxoKey(id, vout), { value: outputValue(o), address: o.address, coinbase: false, height });
        });
      }

      // Coinbase: no puede pagarse mas que recompensa + fees del bloque.
      const coinbase = block.txs[0];
      const cbId = txidOf(coinbase);
      const allowed = blockReward(height) + fees;
      if (totalOut(coinbase) > allowed) {
        return { ok: false, error: `bloque ${height}: coinbase se paga de mas (${totalOut(coinbase)} > ${allowed})` };
      }
      coinbase.outputs.forEach((o, vout) => {
        utxo.set(utxoKey(cbId, vout), { value: outputValue(o), address: o.address, coinbase: true, height });
      });
    }

    return { ok: true, utxo };
  }

  _rebuildUTXOFromActive() {
    const res = this._replay(this.active);
    if (!res.ok) throw new Error('cadena activa quedo invalida: ' + res.error);
    this.utxo = res.utxo;
  }

  // Punto de entrada: intenta sumar un bloque. No lanza; devuelve un status.
  addBlock(block) {
    const hash = blockHash(block);
    if (this.blocks.has(hash)) return { status: 'have', hash };

    const shapeErr = validateBlockShape(block);
    if (shapeErr) return { status: 'invalid', hash, reason: shapeErr };

    const parent = this.blocks.get(block.header.prevHash);
    if (!parent) {
      const list = this.orphans.get(block.header.prevHash) || [];
      list.push(block);
      this.orphans.set(block.header.prevHash, list);
      return { status: 'orphan', hash, need: block.header.prevHash };
    }

    const expBits = this.expectedBitsForChildOf(parent);
    if (block.header.bits !== expBits) {
      return { status: 'invalid', hash, reason: `bits incorrectos (esperaba ${expBits.toString(16)})` };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (block.header.timestamp > nowSec + 300) return { status: 'invalid', hash, reason: 'timestamp muy en el futuro' };
    if (block.header.timestamp < parent.block.header.timestamp - 60) {
      return { status: 'invalid', hash, reason: 'timestamp anterior al del padre' };
    }

    const record = {
      block, hash,
      height: parent.height + 1,
      cumWork: parent.cumWork + workForBits(block.header.bits),
      parentHash: block.header.prevHash,
    };
    this.blocks.set(hash, record);

    const tip = this.tipRecord();
    let status = 'sidechain';
    if (record.cumWork > tip.cumWork) {
      const newActive = this._ancestry(hash).reverse().map((r) => r.hash);
      const res = this._replay(newActive);
      if (!res.ok) {
        this.blocks.delete(hash);
        return { status: 'invalid', hash, reason: res.error };
      }
      const wasReorg = this.tipHash !== record.parentHash;
      this.utxo = res.utxo;
      this.active = newActive;
      this.tipHash = hash;
      status = wasReorg ? 'reorg' : 'connected';
    }

    this._connectOrphans(hash);
    return { status, hash, height: record.height };
  }

  _connectOrphans(parentHash) {
    const waiting = this.orphans.get(parentHash);
    if (!waiting) return;
    this.orphans.delete(parentHash);
    for (const orphan of waiting) this.addBlock(orphan);
  }

  // ---- Consultas para la API, el minero y la wallet ----

  balanceOf(address) {
    let total = 0n;
    for (const u of this.utxo.values()) if (u.address === address) total += u.value;
    return total;
  }

  spendableUtxos(address) {
    const h = this.height();
    const out = [];
    for (const [key, u] of this.utxo.entries()) {
      if (u.address !== address) continue;
      if (u.coinbase && h - u.height < COINBASE_MATURITY) continue;
      const [txid, vout] = key.split(':');
      out.push({ txid, vout: Number(vout), value: u.value.toString(), coinbase: u.coinbase, height: u.height });
    }
    return out;
  }

  findTx(id) {
    for (let hi = this.active.length - 1; hi >= 0; hi--) {
      const rec = this.blocks.get(this.active[hi]);
      for (const tx of rec.block.txs) {
        if (txidOf(tx) === id) {
          return { tx, blockHash: rec.hash, height: rec.height, confirmations: this.height() - rec.height + 1 };
        }
      }
    }
    return null;
  }

  addressHistory(address) {
    const events = [];
    for (let hi = 1; hi < this.active.length; hi++) {
      const rec = this.blocks.get(this.active[hi]);
      for (const tx of rec.block.txs) {
        const id = txidOf(tx);
        let received = 0n;
        for (const o of tx.outputs) if (o.address === address) received += outputValue(o);
        let sent = 0n;
        if (!isCoinbase(tx)) {
          for (const inp of tx.inputs) {
            if (addressOfInput(inp) === address) {
              const prev = this.findTx(inp.txid);
              if (prev && prev.tx.outputs[inp.vout]) sent += outputValue(prev.tx.outputs[inp.vout]);
            }
          }
        }
        if (received > 0n || sent > 0n) {
          events.push({
            txid: id, height: rec.height, blockHash: rec.hash,
            coinbase: isCoinbase(tx),
            received: received.toString(), sent: sent.toString(),
            net: (received - sent).toString(),
          });
        }
      }
    }
    return events.reverse();
  }

  blockView(rec) {
    return {
      hash: rec.hash,
      height: rec.height,
      ...rec.block.header,
      cumWork: rec.cumWork.toString(),
      txCount: rec.block.txs.length,
      txids: rec.block.txs.map(txidOf),
      onActiveChain: this.active[rec.height] === rec.hash,
    };
  }

  latestBlocks(n = 15) {
    const out = [];
    for (let hi = this.active.length - 1; hi >= 0 && out.length < n; hi--) {
      out.push(this.blockView(this.blocks.get(this.active[hi])));
    }
    return out;
  }

  // ---- Serializacion para persistir / sincronizar ----

  exportBlocks() {
    // Todos los bloques conocidos, ordenados por altura para que al importar
    // el padre siempre llegue antes que el hijo.
    return [...this.blocks.values()]
      .sort((a, b) => a.height - b.height)
      .map((r) => r.block)
      .filter((b) => blockHash(b) !== this.active[0]); // el genesis se reconstruye solo
  }

  importBlocks(list) {
    for (const b of list) this.addBlock(b);
  }
}
