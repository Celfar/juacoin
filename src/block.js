// Bloques. Un bloque es un encabezado chico (lo que se hashea para el PoW) mas
// la lista de transacciones. El encabezado se compromete con las tx via el
// merkle root, asi que no se pueden cambiar las tx sin invalidar el PoW.

import { sha256dHex, merkleRoot as merkle } from './sha.js';
import { stableStringify as stringify, txid, isCoinbase, validateShape } from './transaction.js';
import {
  GENESIS_TIMESTAMP, GENESIS_MESSAGE, GENESIS_PREV_HASH, INITIAL_BITS,
  BURN_HASH160, MAX_BLOCK_TXS,
} from '../shared/constants.js';
import { hash160ToAddress } from './address.js';
import { meetsTarget } from './pow.js';

export function blockHash(block) {
  return sha256dHex(Buffer.from(stringify(block.header), 'utf8'));
}

export function computeMerkleRoot(txs) {
  return merkle(txs.map(txid));
}

export function buildBlock({ prevHash, txs, bits, timestamp }) {
  const header = {
    version: 1,
    prevHash,
    merkleRoot: computeMerkleRoot(txs),
    timestamp: timestamp ?? Math.floor(Date.now() / 1000),
    bits,
    nonce: 0,
  };
  return { header, txs };
}

export function buildGenesis() {
  const burnAddress = hash160ToAddress(Buffer.from(BURN_HASH160, 'hex'));
  const coinbase = {
    version: 1,
    locktime: 0,
    inputs: [{ coinbase: `0:${GENESIS_MESSAGE}` }],
    outputs: [{ address: burnAddress, value: '1' }],
  };
  const header = {
    version: 1,
    prevHash: GENESIS_PREV_HASH,
    merkleRoot: computeMerkleRoot([coinbase]),
    timestamp: GENESIS_TIMESTAMP,
    bits: INITIAL_BITS,
    nonce: 0,
  };
  return { header, txs: [coinbase] };
}

// Chequeos del bloque que no dependen del estado de la cadena.
export function validateBlockShape(block, { isGenesis = false } = {}) {
  if (!block || !block.header || !Array.isArray(block.txs)) return 'bloque mal formado';
  const h = block.header;
  if (h.version !== 1) return 'version de bloque desconocida';
  if (typeof h.prevHash !== 'string' || h.prevHash.length !== 64) return 'prevHash invalido';
  if (typeof h.merkleRoot !== 'string' || h.merkleRoot.length !== 64) return 'merkleRoot invalido';
  if (!Number.isInteger(h.timestamp)) return 'timestamp invalido';
  if (!Number.isInteger(h.bits)) return 'bits invalido';
  if (!Number.isInteger(h.nonce) || h.nonce < 0) return 'nonce invalido';

  if (block.txs.length === 0) return 'bloque sin transacciones';
  if (block.txs.length > MAX_BLOCK_TXS) return 'bloque con demasiadas transacciones';
  if (!isCoinbase(block.txs[0])) return 'la primera tx no es coinbase';
  for (let i = 1; i < block.txs.length; i++) {
    if (isCoinbase(block.txs[i])) return 'coinbase fuera de lugar';
  }

  if (computeMerkleRoot(block.txs) !== h.merkleRoot) return 'merkle root no coincide';

  for (let i = 0; i < block.txs.length; i++) {
    if (i === 0) continue; // la coinbase se valida por contexto en chain.js
    const err = validateShape(block.txs[i]);
    if (err) return `tx ${i}: ${err}`;
  }

  if (!isGenesis && !meetsTarget(blockHash(block), h.bits)) return 'no cumple el proof of work';
  return null;
}
