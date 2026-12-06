// Wallet de linea de comandos. Guarda las claves en data/wallets/<nombre>.json
// y habla con un nodo por HTTP para ver saldo y mandar transacciones.
//
//   node src/wallet.js new alice
//   node src/wallet.js address alice
//   node src/wallet.js balance alice --node http://localhost:8801
//   node src/wallet.js send --from alice --to <ADDR> --amount 1.5 --fee 0.01
//   node src/wallet.js history alice

import fs from 'node:fs';
import path from 'node:path';

import { generateKeyPair, publicHexFromPrivatePem } from './keys.js';
import { publicHexToAddress, isValidAddress } from './address.js';
import { signInput, txid as txidOf } from './transaction.js';
import { COIN, SYMBOL } from '../shared/constants.js';

const WALLET_DIR = path.join('data', 'wallets');
fs.mkdirSync(WALLET_DIR, { recursive: true });

function walletPath(name) { return path.join(WALLET_DIR, name + '.json'); }
function loadWallet(name) {
  const p = walletPath(name);
  if (!fs.existsSync(p)) { console.error(`no existe la wallet "${name}"`); process.exit(1); }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function toUnits(str) {
  if (!/^\d+(\.\d+)?$/.test(str)) throw new Error('monto invalido: ' + str);
  const [ent, dec = ''] = str.split('.');
  const decPad = (dec + '00000000').slice(0, 8);
  return BigInt(ent) * COIN + BigInt(decPad);
}
function fromUnits(units) {
  const u = BigInt(units);
  const ent = u / COIN;
  const dec = (u % COIN).toString().padStart(8, '0').replace(/0+$/, '');
  return dec ? `${ent}.${dec}` : `${ent}`;
}

function flags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { f[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return f;
}
function nodeUrl(f) { return (f.node || 'http://localhost:8801').replace(/\/$/, ''); }

async function api(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

const [cmd, ...rest] = process.argv.slice(2);

switch (cmd) {
  case 'new': {
    const name = rest[0];
    if (!name) { console.error('falta el nombre'); process.exit(1); }
    if (fs.existsSync(walletPath(name))) { console.error('ya existe'); process.exit(1); }
    const { privatePem, publicHex } = generateKeyPair();
    const address = publicHexToAddress(publicHex);
    fs.writeFileSync(walletPath(name), JSON.stringify({ name, privatePem, publicHex, address }, null, 2));
    console.log(`wallet "${name}" creada`);
    console.log('direccion:', address);
    break;
  }

  case 'list': {
    const files = fs.readdirSync(WALLET_DIR).filter((f) => f.endsWith('.json'));
    if (!files.length) { console.log('no hay wallets'); break; }
    for (const f of files) {
      const w = JSON.parse(fs.readFileSync(path.join(WALLET_DIR, f), 'utf8'));
      console.log(w.name.padEnd(16), w.address);
    }
    break;
  }

  case 'address': {
    console.log(loadWallet(rest[0]).address);
    break;
  }

  case 'balance': {
    const w = loadWallet(rest[0]);
    const f = flags(rest.slice(1));
    const info = await api(`${nodeUrl(f)}/address/${w.address}`);
    console.log(`${fromUnits(info.balance)} ${SYMBOL}`);
    console.log(`(${info.spendable.length} salidas gastables)`);
    break;
  }

  case 'history': {
    const w = loadWallet(rest[0]);
    const f = flags(rest.slice(1));
    const info = await api(`${nodeUrl(f)}/address/${w.address}`);
    if (!info.history.length) { console.log('sin movimientos'); break; }
    for (const h of info.history) {
      const sign = BigInt(h.net) >= 0n ? '+' : '';
      console.log(`bloque ${String(h.height).padStart(4)}  ${sign}${fromUnits(h.net)} ${SYMBOL}  ${h.coinbase ? '(mineria)' : ''}  ${h.txid.slice(0, 16)}`);
    }
    break;
  }

  case 'send': {
    const f = flags(rest);
    const w = loadWallet(f.from);
    if (!isValidAddress(f.to)) { console.error('direccion destino invalida'); process.exit(1); }
    const amount = toUnits(f.amount);
    const fee = toUnits(f.fee || '0.001');
    const node = nodeUrl(f);

    const { utxos } = await api(`${node}/utxos/${w.address}`);
    utxos.sort((a, b) => (BigInt(b.value) > BigInt(a.value) ? 1 : -1));

    const chosen = [];
    let sum = 0n;
    for (const u of utxos) {
      chosen.push(u);
      sum += BigInt(u.value);
      if (sum >= amount + fee) break;
    }
    if (sum < amount + fee) {
      console.error(`saldo insuficiente: tenes ${fromUnits(sum)} y necesitas ${fromUnits(amount + fee)}`);
      process.exit(1);
    }

    const outputs = [{ address: f.to, value: amount.toString() }];
    const change = sum - amount - fee;
    if (change > 0n) outputs.push({ address: w.address, value: change.toString() });

    const tx = {
      version: 1,
      locktime: 0,
      inputs: chosen.map((u) => ({ txid: u.txid, vout: u.vout })),
      outputs,
    };
    for (let i = 0; i < tx.inputs.length; i++) signInput(tx, i, w.privatePem, w.publicHex);

    const r = await api(`${node}/tx`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tx }),
    });
    console.log('tx enviada:', r.txid);
    console.log(`  ${fromUnits(amount)} ${SYMBOL} a ${f.to}`);
    console.log(`  fee ${fromUnits(fee)}  vuelto ${fromUnits(change)}`);
    console.log('  (local txid check:', txidOf(tx) === r.txid ? 'ok)' : 'MISMATCH)');
    break;
  }

  default:
    console.log(`comandos: new <nombre> | list | address <nombre> | balance <nombre> | history <nombre> | send --from --to --amount --fee`);
}
