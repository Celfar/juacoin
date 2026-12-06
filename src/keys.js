// Claves y firmas. Curva secp256k1 (la misma de Bitcoin y Ethereum), usando
// solo el modulo crypto nativo de Node.
//
// Guardamos la clave privada como PEM (pkcs8) y la publica como el punto sin
// comprimir de 65 bytes en hex (0x04 || X || Y). Para verificar una firma
// reconstruimos la clave publica pegandole a ese punto el prefijo DER fijo
// que corresponde a secp256k1.

import { generateKeyPairSync, createPrivateKey, createPublicKey, sign as ecSign, verify as ecVerify } from 'node:crypto';

// Prefijo SubjectPublicKeyInfo para una clave publica secp256k1 sin comprimir.
const SPKI_PREFIX = Buffer.from('3056301006072a8648ce3d020106052b8104000a034200', 'hex');

export function generateKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const point = spki.subarray(spki.length - 65);
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicHex: point.toString('hex'),
  };
}

export function publicHexFromPrivatePem(privatePem) {
  const priv = createPrivateKey(privatePem);
  const pub = createPublicKey(priv);
  const spki = pub.export({ type: 'spki', format: 'der' });
  return spki.subarray(spki.length - 65).toString('hex');
}

function publicKeyObjectFromHex(publicHex) {
  const point = Buffer.from(publicHex, 'hex');
  if (point.length !== 65 || point[0] !== 0x04) {
    throw new Error('clave publica invalida (se espera punto sin comprimir de 65 bytes)');
  }
  const der = Buffer.concat([SPKI_PREFIX, point]);
  return createPublicKey({ key: der, format: 'der', type: 'spki' });
}

// digest: Buffer de 32 bytes (normalmente un sha256d). Devuelve la firma DER en hex.
export function signDigest(privatePem, digest) {
  const priv = createPrivateKey(privatePem);
  return ecSign('sha256', digest, priv).toString('hex');
}

export function verifyDigest(publicHex, digest, signatureHex) {
  try {
    const pub = publicKeyObjectFromHex(publicHex);
    return ecVerify('sha256', digest, pub, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}
