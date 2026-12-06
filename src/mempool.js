// Mempool: transacciones validas que todavia no entraron en un bloque. El
// minero saca de aca. Rechaza lo que ya no cierra contra el UTXO actual y lo
// que quiere gastar una salida que otra tx del mempool ya esta gastando.

import { validateShape, isCoinbase, totalOut, outputValue, addressOfInput, txid as txidOf } from './transaction.js';

export class Mempool {
  constructor(chain) {
    this.chain = chain;
    this.txs = new Map();       // txid -> { tx, fee }
    this.spent = new Map();     // "txid:vout" -> txid que lo gasta
  }

  has(id) { return this.txs.has(id); }
  get(id) { return this.txs.get(id)?.tx || null; }
  all() { return [...this.txs.values()]; }
  size() { return this.txs.size; }

  add(tx) {
    if (isCoinbase(tx)) return { ok: false, error: 'no se aceptan coinbase sueltas' };
    const id = txidOf(tx);
    if (this.txs.has(id)) return { ok: false, error: 'ya esta en el mempool' };

    const shapeErr = validateShape(tx);
    if (shapeErr) return { ok: false, error: shapeErr };

    let inSum = 0n;
    for (const inp of tx.inputs) {
      const key = inp.txid + ':' + inp.vout;
      if (this.spent.has(key)) return { ok: false, error: 'doble gasto contra el mempool: ' + key };
      const u = this.chain.utxo.get(key);
      if (!u) return { ok: false, error: 'gasta una salida inexistente o ya confirmada como gastada: ' + key };
      if (addressOfInput(inp) !== u.address) return { ok: false, error: 'la firma no corresponde al dueno de ' + key };
      inSum += u.value;
    }
    const outSum = totalOut(tx);
    if (outSum > inSum) return { ok: false, error: 'gasta mas de lo que tiene' };
    const fee = inSum - outSum;

    this.txs.set(id, { tx, fee });
    for (const inp of tx.inputs) this.spent.set(inp.txid + ':' + inp.vout, id);
    return { ok: true, txid: id, fee: fee.toString() };
  }

  // Despues de aceptar un bloque: sacar lo que entro y revalidar el resto.
  refresh(includedTxids = []) {
    for (const id of includedTxids) this._remove(id);
    for (const [id, { tx }] of [...this.txs.entries()]) {
      let bad = false;
      for (const inp of tx.inputs) {
        if (!this.chain.utxo.get(inp.txid + ':' + inp.vout)) { bad = true; break; }
      }
      if (bad) this._remove(id);
    }
  }

  _remove(id) {
    const entry = this.txs.get(id);
    if (!entry) return;
    for (const inp of entry.tx.inputs) {
      if (this.spent.get(inp.txid + ':' + inp.vout) === id) this.spent.delete(inp.txid + ':' + inp.vout);
    }
    this.txs.delete(id);
  }

  // Seleccion para un bloque: mayor fee primero.
  pickForBlock(max) {
    return this.all().sort((a, b) => (b.fee > a.fee ? 1 : -1)).slice(0, max).map((e) => e.tx);
  }
}
