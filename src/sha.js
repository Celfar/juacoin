// Hashing. Juacoin usa sha256d (doble SHA-256) para bloques y transacciones,
// igual que Bitcoin, y hash160 (SHA-256 y despues RIPEMD-160) para direcciones.

import { createHash } from 'node:crypto';

export function sha256(buf) {
  return createHash('sha256').update(buf).digest();
}

export function sha256d(buf) {
  return sha256(sha256(buf));
}

export function sha256dHex(buf) {
  return sha256d(buf).toString('hex');
}

// hash160 = ripemd160(sha256(x)). Si el openssl del sistema no trae ripemd160
// (pasa en algunos builds nuevos), caemos a los primeros 20 bytes de sha256d.
// Es menos "canonico" pero para el experimento sirve igual y no rompe nada.
let ripemdOk = true;
try {
  createHash('ripemd160');
} catch {
  ripemdOk = false;
}

export function hash160(buf) {
  const s = sha256(buf);
  if (ripemdOk) return createHash('ripemd160').update(s).digest();
  return sha256(s).subarray(0, 20);
}

// Merkle root de una lista de txids (hex). Si la cantidad es impar se duplica
// el ultimo, igual que Bitcoin.
export function merkleRoot(txids) {
  if (txids.length === 0) return '0'.repeat(64);
  let level = txids.map((h) => Buffer.from(h, 'hex'));
  while (level.length > 1) {
    if (level.length % 2 === 1) level.push(level[level.length - 1]);
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(sha256d(Buffer.concat([level[i], level[i + 1]])));
    }
    level = next;
  }
  return level[0].toString('hex');
}
