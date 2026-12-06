// Direcciones en base58check, igual formato que Bitcoin:
//   base58( version(1) || hash160(pubkey)(20) || checksum(4) )
// donde checksum son los primeros 4 bytes de sha256d(version || hash160).

import { sha256d, hash160 } from './sha.js';
import { ADDRESS_VERSION } from '../shared/constants.js';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58encode(buf) {
  let x = BigInt('0x' + (buf.toString('hex') || '0'));
  let out = '';
  while (x > 0n) {
    const rem = Number(x % 58n);
    x = x / 58n;
    out = ALPHABET[rem] + out;
  }
  for (const byte of buf) {
    if (byte === 0) out = ALPHABET[0] + out;
    else break;
  }
  return out;
}

function base58decode(str) {
  let x = 0n;
  for (const ch of str) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('caracter invalido en base58: ' + ch);
    x = x * 58n + BigInt(idx);
  }
  let hex = x.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let bytes = Buffer.from(hex, 'hex');
  let leading = 0;
  for (const ch of str) {
    if (ch === ALPHABET[0]) leading++;
    else break;
  }
  return Buffer.concat([Buffer.alloc(leading), bytes]);
}

export function hash160ToAddress(h160) {
  const payload = Buffer.concat([Buffer.from([ADDRESS_VERSION]), h160]);
  const checksum = sha256d(payload).subarray(0, 4);
  return base58encode(Buffer.concat([payload, checksum]));
}

export function publicHexToAddress(publicHex) {
  return hash160ToAddress(hash160(Buffer.from(publicHex, 'hex')));
}

// Devuelve el hash160 (Buffer) si la direccion es valida, o null si no.
export function addressToHash160(addr) {
  let raw;
  try {
    raw = base58decode(addr);
  } catch {
    return null;
  }
  if (raw.length !== 25) return null;
  const payload = raw.subarray(0, 21);
  const checksum = raw.subarray(21);
  const expected = sha256d(payload).subarray(0, 4);
  if (!checksum.equals(expected)) return null;
  if (payload[0] !== ADDRESS_VERSION) return null;
  return payload.subarray(1);
}

export function isValidAddress(addr) {
  return addressToHash160(addr) !== null;
}
