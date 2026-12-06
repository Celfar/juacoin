// Levanta una red local de 3 nodos enlazados y un explorer. Dos nodos minan
// (A y C), a direcciones de dos wallets que se crean solas la primera vez.
//
//   node scripts/devnet.js
//
// Despues, en otra consola:
//   node src/wallet.js balance devnet-a
//   node src/wallet.js send --from devnet-a --to <ADDR> --amount 1 --node http://localhost:8801

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateKeyPair } from '../src/keys.js';
import { publicHexToAddress } from '../src/address.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WALLET_DIR = path.join(root, 'data', 'wallets');
fs.mkdirSync(WALLET_DIR, { recursive: true });

function ensureWallet(name) {
  const p = path.join(WALLET_DIR, name + '.json');
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  const { privatePem, publicHex } = generateKeyPair();
  const address = publicHexToAddress(publicHex);
  fs.writeFileSync(p, JSON.stringify({ name, privatePem, publicHex, address }, null, 2));
  console.log(`wallet ${name} creada -> ${address}`);
  return { name, privatePem, publicHex, address };
}

const a = ensureWallet('devnet-a');
const b = ensureWallet('devnet-b');

const nodeScript = path.join(root, 'src', 'node.js');
const procs = [];
function launch(a) {
  const p = spawn(process.execPath, [nodeScript, ...a], { cwd: root, stdio: 'inherit' });
  procs.push(p);
}

// A mina rapido, C mina tambien (para que compitan y a veces haya forks), B solo observa.
launch(['--http', '8801', '--p2p', '9801', '--name', 'A', '--mine', '--miner-address', a.address]);
setTimeout(() => launch(['--http', '8802', '--p2p', '9802', '--name', 'B', '--peers', 'localhost:9801']), 600);
setTimeout(() => launch(['--http', '8803', '--p2p', '9803', '--name', 'C', '--peers', 'localhost:9801,localhost:9802', '--mine', '--miner-address', b.address]), 1200);

// explorer aparte (no es un nodo)
setTimeout(() => {
  const p = spawn(process.execPath, [path.join(root, 'scripts', 'serve-explorer.js'), '8080'], { cwd: root, stdio: 'inherit' });
  procs.push(p);
  console.log('\n  explorer:  http://localhost:8080');
  console.log('  nodo A:    http://localhost:8801/info  (mina a devnet-a)');
  console.log('  nodo B:    http://localhost:8802/info');
  console.log('  nodo C:    http://localhost:8803/info  (mina a devnet-b)\n');
}, 1800);

function stopAll() { for (const p of procs) { try { p.kill(); } catch {} } process.exit(0); }
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
