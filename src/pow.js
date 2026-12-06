// Proof of Work y dificultad. Formato compacto de la dificultad (nBits) igual
// que Bitcoin: un byte de exponente y 3 bytes de mantisa que representan el
// "target". Un hash de bloque vale si, leido como numero, es menor o igual al
// target. Cuanto mas chico el target, mas dificil.

import { POW_LIMIT_BITS, BLOCK_TIME_TARGET, RETARGET_INTERVAL, MAX_RETARGET_FACTOR } from '../shared/constants.js';

const MAX_256 = 1n << 256n;

export function bitsToTarget(bits) {
  const exponent = bits >>> 24;
  const mantissa = BigInt(bits & 0x007fffff);
  if (exponent <= 3) return mantissa >> BigInt(8 * (3 - exponent));
  return mantissa << BigInt(8 * (exponent - 3));
}

export function targetToBits(target) {
  let hex = target.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let bytes = Buffer.from(hex, 'hex');
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  bytes = bytes.subarray(i);

  let exponent = bytes.length;
  let mantissa;
  if (bytes.length >= 3) {
    mantissa = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
  } else {
    mantissa = 0;
    for (const b of bytes) mantissa = (mantissa << 8) | b;
    mantissa <<= 8 * (3 - bytes.length);
  }
  if (mantissa & 0x00800000) {
    mantissa >>>= 8;
    exponent += 1;
  }
  return ((exponent << 24) | mantissa) >>> 0;
}

export function hashToBigInt(hashHex) {
  return BigInt('0x' + hashHex);
}

export function meetsTarget(hashHex, bits) {
  return hashToBigInt(hashHex) <= bitsToTarget(bits);
}

// Trabajo esperado para encontrar un bloque de esta dificultad. Sirve para
// comparar cadenas: gana la de mayor trabajo acumulado, no la mas larga.
export function workForBits(bits) {
  const target = bitsToTarget(bits);
  return MAX_256 / (target + 1n);
}

// Dificultad del proximo bloque. Se ajusta cada RETARGET_INTERVAL bloques
// mirando cuanto tardaron realmente vs. cuanto deberian haber tardado.
export function nextBits(prevBits, actualTimespanSeconds) {
  const expected = BLOCK_TIME_TARGET * RETARGET_INTERVAL;
  let actual = actualTimespanSeconds;
  const min = Math.floor(expected / MAX_RETARGET_FACTOR);
  const max = expected * MAX_RETARGET_FACTOR;
  if (actual < min) actual = min;
  if (actual > max) actual = max;

  let target = bitsToTarget(prevBits);
  target = (target * BigInt(Math.round(actual))) / BigInt(expected);

  const limit = bitsToTarget(POW_LIMIT_BITS);
  if (target > limit) target = limit;
  if (target <= 0n) target = 1n;
  return targetToBits(target);
}

// Numero de dificultad legible (1.0 = dificultad del techo POW_LIMIT).
export function difficultyOf(bits) {
  const limit = Number(bitsToTarget(POW_LIMIT_BITS));
  const cur = Number(bitsToTarget(bits));
  return limit / cur;
}
