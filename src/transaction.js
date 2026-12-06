// Transacciones. Modelo UTXO: cada salida (output) es una "moneda" que despues
// se gasta entera como entrada (input) de otra transaccion. El que arma la tx
// se ocupa de devolverse el vuelto.
//
// Forma de una tx:
//   {
//     version, locktime,
//     inputs:  [ { txid, vout, sig, pubkey } ]        // referencia a una salida previa
//     outputs: [ { value: "<enteros>", address } ]
//   }
// Coinbase (primera tx de cada bloque, la que crea las monedas del minero):
//   inputs: [ { coinbase: "<texto/hex libre>" } ]

import { sha256d, sha256dHex } from './sha.js';
import { verifyDigest, signDigest } from './keys.js';
import { addressToHash160, hash160ToAddress } from './address.js';
import { hash160 } from './sha.js';

// JSON con claves ordenadas, para que el hash de una tx sea siempre el mismo.
export function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function isCoinbase(tx) {
  return tx.inputs.length === 1 && typeof tx.inputs[0].coinbase === 'string';
}

export function txid(tx) {
  return sha256dHex(Buffer.from(stableStringify(tx), 'utf8'));
}

// Lo que firma cada input: se compromete con todas las salidas y con el punto
// exacto que esta gastando. Si alguien toca una salida, la firma deja de valer.
export function signingDigest(tx, inputIndex) {
  const preimage = {
    version: tx.version,
    locktime: tx.locktime,
    outputs: tx.outputs,
    spend: { txid: tx.inputs[inputIndex].txid, vout: tx.inputs[inputIndex].vout },
  };
  return sha256d(Buffer.from(stableStringify(preimage), 'utf8'));
}

export function signInput(tx, inputIndex, privatePem, publicHex) {
  const digest = signingDigest(tx, inputIndex);
  tx.inputs[inputIndex].sig = signDigest(privatePem, digest);
  tx.inputs[inputIndex].pubkey = publicHex;
}

export function buildOutput(address, value) {
  return { address, value: value.toString() };
}

export function buildCoinbase(height, address, value, tag = '') {
  return {
    version: 1,
    locktime: 0,
    inputs: [{ coinbase: `${height}:${tag}` }],
    outputs: [buildOutput(address, value)],
  };
}

export function outputValue(out) {
  return BigInt(out.value);
}

export function totalOut(tx) {
  return tx.outputs.reduce((acc, o) => acc + outputValue(o), 0n);
}

// Chequeos que no dependen del resto de la cadena (forma, rangos, firmas contra
// la clave declarada). La validacion de "esa salida existe y no fue gastada" y
// de que la direccion de la salida gastada coincide con la pubkey se hace en
// chain.js, que es quien conoce el conjunto UTXO.
export function validateShape(tx) {
  if (!tx || typeof tx !== 'object') return 'tx no es objeto';
  if (tx.version !== 1) return 'version desconocida';
  if (tx.locktime !== 0) return 'locktime no soportado';
  if (!Array.isArray(tx.inputs) || tx.inputs.length === 0) return 'sin inputs';
  if (!Array.isArray(tx.outputs) || tx.outputs.length === 0) return 'sin outputs';

  for (const o of tx.outputs) {
    if (typeof o.address !== 'string' || !addressToHash160(o.address)) return 'output con direccion invalida';
    let v;
    try { v = BigInt(o.value); } catch { return 'output con value no entero'; }
    if (v <= 0n) return 'output con value <= 0';
  }

  if (isCoinbase(tx)) {
    if (tx.inputs[0].coinbase.length > 200) return 'coinbase demasiado largo';
    return null;
  }

  const seen = new Set();
  for (let i = 0; i < tx.inputs.length; i++) {
    const inp = tx.inputs[i];
    if (typeof inp.txid !== 'string' || inp.txid.length !== 64) return 'input sin txid valido';
    if (!Number.isInteger(inp.vout) || inp.vout < 0) return 'input sin vout valido';
    const key = inp.txid + ':' + inp.vout;
    if (seen.has(key)) return 'input duplicado en la misma tx';
    seen.add(key);
    if (typeof inp.sig !== 'string' || typeof inp.pubkey !== 'string') return 'input sin firma';
    const digest = signingDigest(tx, i);
    if (!verifyDigest(inp.pubkey, digest, inp.sig)) return 'firma invalida en input ' + i;
  }
  return null;
}

// La direccion que "posee" un input, derivada de la pubkey que trae la firma.
export function addressOfInput(inp) {
  return hash160ToAddress(hash160(Buffer.from(inp.pubkey, 'hex')));
}
