// Arranca UN nodo para sumarse a la red de otro (para jugar entre varias
// maquinas). Crea la wallet si no existe y mina hacia ella.
//
//   node scripts/peer.js <mi-nombre> <ip-o-host-del-nodo-a-conectar>
//
// Ejemplos:
//   node scripts/peer.js bob 192.168.1.40:9801      (conecta al nodo de otra persona)
//   node scripts/peer.js alice                     (nodo semilla, sin conectar a nadie)
//
// Opciones por variable de entorno:
//   HTTP=8801  P2P=9801  MINE=1   (MINE=0 para no minar, solo mirar)

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateKeyPair } from '../src/keys.js';
import { publicHexToAddress } from '../src/address.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2];
const bootstrap = process.argv[3] || null;

if (!name) {
  console.error('falta tu nombre:  node scripts/peer.js <nombre> [ip:puerto]');
  process.exit(1);
}

const WALLET_DIR = path.join(root, 'data', 'wallets');
fs.mkdirSync(WALLET_DIR, { recursive: true });
const wp = path.join(WALLET_DIR, name + '.json');

let wallet;
if (fs.existsSync(wp)) {
  wallet = JSON.parse(fs.readFileSync(wp, 'utf8'));
} else {
  const { privatePem, publicHex } = generateKeyPair();
  wallet = { name, privatePem, publicHex, address: publicHexToAddress(publicHex) };
  fs.writeFileSync(wp, JSON.stringify(wallet, null, 2));
  console.log(`wallet "${name}" creada`);
}

const HTTP = process.env.HTTP || '8801';
const P2P = process.env.P2P || '9801';
const MINE = process.env.MINE !== '0';

const nodeArgs = [
  path.join(root, 'src', 'node.js'),
  '--http', HTTP,
  '--p2p', P2P,
  '--name', name,
];
if (bootstrap) nodeArgs.push('--peers', bootstrap);
if (MINE) nodeArgs.push('--mine', '--miner-address', wallet.address);

console.log(`\n  tu direccion:  ${wallet.address}`);
console.log(`  API local:     http://localhost:${HTTP}/info`);
console.log(`  tu puerto P2P: ${P2P}  (si queres que otros se conecten a vos, tiene que ser alcanzable)`);
if (bootstrap) console.log(`  conectando a:  ${bootstrap}`);
console.log('');

const child = spawn(process.execPath, nodeArgs, { cwd: root, stdio: 'inherit' });
child.on('exit', (c) => process.exit(c ?? 0));
process.on('SIGINT', () => child.kill());
