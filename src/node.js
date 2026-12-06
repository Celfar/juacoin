// Nodo Juacoin: mantiene la cadena, habla con otros nodos por WebSocket, mina
// si se lo pedis y expone una API HTTP para la wallet y el explorer.
//
// Uso:
//   node src/node.js --http 8801 --p2p 9801 --name A
//   node src/node.js --http 8802 --p2p 9802 --name B --peers localhost:9801 --mine --miner-address <ADDR>

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

import { Blockchain } from './chain.js';
import { Mempool } from './mempool.js';
import { buildBlock, blockHash, computeMerkleRoot } from './block.js';
import { buildCoinbase, txid as txidOf } from './transaction.js';
import { meetsTarget, difficultyOf, bitsToTarget } from './pow.js';
import { isValidAddress } from './address.js';
import {
  MAX_BLOCK_TXS, blockReward, PROTOCOL_VERSION, NAME, SYMBOL, BLOCK_TIME_TARGET,
} from '../shared/constants.js';

// ---------- argumentos ----------
function parseArgs(argv) {
  const a = { http: 8801, p2p: 9801, peers: [], mine: false, minerAddress: null, name: null, data: null };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--http') a.http = Number(argv[++i]);
    else if (k === '--p2p') a.p2p = Number(argv[++i]);
    else if (k === '--peers') a.peers = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--mine') a.mine = true;
    else if (k === '--miner-address') a.minerAddress = argv[++i];
    else if (k === '--name') a.name = argv[++i];
    else if (k === '--data') a.data = argv[++i];
  }
  return a;
}
const args = parseArgs(process.argv);
const LABEL = args.name || `node-${args.http}`;
const DATA_DIR = args.data || path.join('data', LABEL);
fs.mkdirSync(DATA_DIR, { recursive: true });
const CHAIN_FILE = path.join(DATA_DIR, 'chain.json');

function log(...m) { console.log(`[${LABEL}]`, ...m); }

// ---------- estado ----------
const chain = new Blockchain();
const mempool = new Mempool(chain);

if (fs.existsSync(CHAIN_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CHAIN_FILE, 'utf8'));
    chain.importBlocks(saved);
    log(`cadena cargada del disco, altura ${chain.height()}`);
  } catch (e) {
    log('no se pudo cargar la cadena guardada:', e.message);
  }
}

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(CHAIN_FILE, JSON.stringify(chain.exportBlocks()));
  }, 300);
}

// ---------- P2P ----------
const peers = new Set(); // sockets
function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  for (const p of peers) if (p !== except && p.readyState === WebSocket.OPEN) p.send(s);
}

function sendHello(sock) {
  sock.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, height: chain.height(), tip: chain.tipHash }));
}

function handleMessage(sock, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }

  switch (msg.t) {
    case 'hello': {
      sock.meta = { height: msg.height, tip: msg.tip };
      if (msg.height > chain.height()) sock.send(JSON.stringify({ t: 'get_blocks', from: chain.height() + 1 }));
      break;
    }
    case 'get_blocks': {
      const from = Math.max(1, msg.from | 0);
      const blocks = [];
      for (let h = from; h <= chain.height() && blocks.length < 40; h++) {
        blocks.push(chain.getRecord(h).block);
      }
      sock.send(JSON.stringify({ t: 'blocks_batch', blocks, next: from + blocks.length }));
      break;
    }
    case 'blocks_batch': {
      let progressed = false;
      for (const b of msg.blocks) {
        const r = chain.addBlock(b);
        if (r.status === 'connected' || r.status === 'reorg') progressed = true;
        if (r.status === 'orphan' && r.need) sock.send(JSON.stringify({ t: 'get_block', hash: r.need }));
      }
      if (msg.blocks.length === 40 && chain.height() < (sock.meta?.height ?? 0)) {
        sock.send(JSON.stringify({ t: 'get_blocks', from: chain.height() + 1 }));
      }
      if (progressed) {
        mempool.refresh(collectActiveTxids());
        persist();
        broadcast({ t: 'inv_block', hash: chain.tipHash }, sock);
        log(`sincronizado hasta altura ${chain.height()} (dif ${difficultyOf(chain.tipRecord().block.header.bits).toFixed(2)})`);
      }
      break;
    }
    case 'inv_block': {
      if (!chain.hasBlock(msg.hash)) sock.send(JSON.stringify({ t: 'get_block', hash: msg.hash }));
      break;
    }
    case 'get_block': {
      const rec = chain.getRecord(msg.hash);
      if (rec) sock.send(JSON.stringify({ t: 'block', block: rec.block }));
      break;
    }
    case 'block': {
      const r = chain.addBlock(msg.block);
      if (r.status === 'orphan' && r.need) {
        sock.send(JSON.stringify({ t: 'get_block', hash: r.need }));
      } else if (r.status === 'connected' || r.status === 'reorg' || r.status === 'sidechain') {
        if (r.status !== 'sidechain') {
          mempool.refresh(collectActiveTxids());
          broadcast({ t: 'inv_block', hash: blockHash(msg.block) }, sock);
          log(`bloque ${r.height} aceptado por red (${r.status})`);
        }
        persist();
      } else if (r.status === 'invalid') {
        log(`bloque rechazado de un peer: ${r.reason}`);
      }
      break;
    }
    case 'inv_tx': {
      if (!mempool.has(msg.txid) && !chain.findTx(msg.txid)) sock.send(JSON.stringify({ t: 'get_tx', txid: msg.txid }));
      break;
    }
    case 'get_tx': {
      const tx = mempool.get(msg.txid);
      if (tx) sock.send(JSON.stringify({ t: 'tx', tx }));
      break;
    }
    case 'tx': {
      const res = mempool.add(msg.tx);
      if (res.ok) {
        broadcast({ t: 'inv_tx', txid: res.txid }, sock);
        log(`tx ${res.txid.slice(0, 12)} al mempool (fee ${res.fee})`);
      }
      break;
    }
  }
}

function wireSocket(sock) {
  peers.add(sock);
  sock.on('message', (d) => handleMessage(sock, d.toString()));
  sock.on('close', () => peers.delete(sock));
  sock.on('error', () => {});
  sendHello(sock);
}

const wss = new WebSocketServer({ port: args.p2p });
wss.on('connection', wireSocket);
wss.on('listening', () => log(`P2P escuchando en ws://localhost:${args.p2p}`));

function connectToPeer(hostport) {
  // Por defecto WebSocket sin TLS (red local o VPN). Los bloques y las tx son publicos y van firmados;
  // para cruzar internet sin VPN se puede pasar el peer con esquema completo (wss, por ejemplo puerto 443).
  const url = /^wss?:\/\//.test(hostport) ? hostport : `ws://${hostport}`; // nosemgrep: javascript.lang.security.detect-insecure-websocket.detect-insecure-websocket
  const sock = new WebSocket(url);
  sock.on('open', () => { log(`conectado a peer ${hostport}`); wireSocket(sock); });
  sock.on('error', () => {});
  sock.on('close', () => {
    peers.delete(sock);
    setTimeout(() => connectToPeer(hostport), 3000); // reintento
  });
}
for (const hp of args.peers) connectToPeer(hp);

function collectActiveTxids() {
  const ids = [];
  for (let h = 1; h <= chain.height(); h++) {
    for (const tx of chain.getRecord(h).block.txs) ids.push(txidOf(tx));
  }
  return ids;
}

// ---------- minero ----------
let mining = args.mine;
if (mining && !isValidAddress(args.minerAddress)) {
  log('ATENCION: --mine sin --miner-address valida. No se mina.');
  mining = false;
}

let candidate = null;
let candidateTipHash = null;
let candidateBuiltAt = 0;
let extraNonce = 0;

function buildCandidate() {
  const tipRec = chain.tipRecord();
  const height = chain.height() + 1;
  const picked = mempool.pickForBlock(MAX_BLOCK_TXS - 1);
  let fees = 0n;
  for (const t of picked) {
    const entry = mempool.txs.get(txidOf(t));
    if (entry) fees += entry.fee;
  }
  const reward = blockReward(height) + fees;
  const coinbase = buildCoinbase(height, args.minerAddress, reward, `${LABEL}/${extraNonce}`);
  const txs = [coinbase, ...picked];
  const bits = chain.expectedBitsForChildOf(tipRec);
  candidate = buildBlock({
    prevHash: chain.tipHash,
    txs,
    bits,
    timestamp: Math.max(Math.floor(Date.now() / 1000), tipRec.block.header.timestamp + 1),
  });
  candidateTipHash = chain.tipHash;
  candidateBuiltAt = Date.now();
}

function mineTick() {
  if (!mining) return setTimeout(mineTick, 500);

  if (!candidate || candidateTipHash !== chain.tipHash || Date.now() - candidateBuiltAt > 2000) {
    buildCandidate();
  }

  const BATCH = 15000;
  const bits = candidate.header.bits;
  for (let i = 0; i < BATCH; i++) {
    candidate.header.nonce++;
    if (candidate.header.nonce > 0xffffffff) {
      candidate.header.nonce = 0;
      extraNonce++;
      candidate.txs[0] = buildCoinbase(chain.height() + 1, args.minerAddress, candidateReward(), `${LABEL}/${extraNonce}`);
      candidate.header.merkleRoot = computeMerkleRoot(candidate.txs);
      candidate.header.timestamp = Math.floor(Date.now() / 1000);
    }
    const h = blockHash(candidate);
    if (meetsTarget(h, bits)) {
      const found = { header: { ...candidate.header }, txs: candidate.txs.map((t) => t) };
      const r = chain.addBlock(found);
      if (r.status === 'connected' || r.status === 'reorg') {
        mempool.refresh(found.txs.map(txidOf));
        persist();
        broadcast({ t: 'inv_block', hash: h });
        broadcast({ t: 'block', block: found });
        log(`MINADO bloque ${r.height}  hash ${h.slice(0, 16)}  dif ${difficultyOf(bits).toFixed(2)}  txs ${found.txs.length}`);
      } else {
        log(`bloque minado pero rechazado localmente: ${r.reason || r.status}`);
      }
      candidate = null;
      break;
    }
  }
  setImmediate(mineTick);
}
function candidateReward() {
  const height = chain.height() + 1;
  let fees = 0n;
  for (let i = 1; i < (candidate?.txs.length || 1); i++) {
    const entry = mempool.txs.get(txidOf(candidate.txs[i]));
    if (entry) fees += entry.fee;
  }
  return blockReward(height) + fees;
}
if (mining) { log(`minando hacia ${args.minerAddress}`); mineTick(); }

// ---------- API HTTP ----------
function jsonReplacer(_k, v) { return typeof v === 'bigint' ? v.toString() : v; }
function send(res, code, obj) {
  const body = JSON.stringify(obj, jsonReplacer, 2);
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

function infoPayload() {
  const tip = chain.tipRecord();
  const bits = tip.block.header.bits;
  return {
    name: NAME, symbol: SYMBOL,
    height: chain.height(),
    tip: chain.tipHash,
    bits: '0x' + bits.toString(16),
    target: '0x' + bitsToTarget(bits).toString(16),
    difficulty: Number(difficultyOf(bits).toFixed(4)),
    blockTimeTarget: BLOCK_TIME_TARGET,
    reward: blockReward(chain.height() + 1).toString(),
    cumulativeWork: tip.cumWork.toString(),
    mempool: mempool.size(),
    peers: [...peers].filter((p) => p.readyState === WebSocket.OPEN).length,
    knownBlocks: chain.blocks.size,
    mining,
  };
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);

  try {
    if (req.method === 'GET' && parts.length === 0) {
      return send(res, 200, { ...infoPayload(), endpoints: ['/info', '/blocks', '/block/:id', '/tx/:id', '/address/:addr', '/utxos/:addr', '/mempool', '/peers', 'POST /tx'] });
    }
    if (req.method === 'GET' && parts[0] === 'info') return send(res, 200, infoPayload());

    if (req.method === 'GET' && parts[0] === 'blocks') {
      const limit = Math.min(200, Number(url.searchParams.get('limit')) || 20);
      const from = url.searchParams.get('from');
      let list;
      if (from !== null) {
        list = [];
        for (let h = Number(from); h <= chain.height() && list.length < limit; h++) list.push(chain.blockView(chain.getRecord(h)));
      } else {
        list = chain.latestBlocks(limit);
      }
      return send(res, 200, { height: chain.height(), blocks: list });
    }

    if (req.method === 'GET' && parts[0] === 'block' && parts[1]) {
      const key = /^\d+$/.test(parts[1]) ? Number(parts[1]) : parts[1];
      const rec = chain.getRecord(key);
      if (!rec) return send(res, 404, { error: 'bloque no encontrado' });
      return send(res, 200, { ...chain.blockView(rec), txs: rec.block.txs });
    }

    if (req.method === 'GET' && parts[0] === 'tx' && parts[1]) {
      const found = chain.findTx(parts[1]);
      if (found) return send(res, 200, { ...found, status: 'confirmed' });
      const m = mempool.get(parts[1]);
      if (m) return send(res, 200, { tx: m, status: 'mempool', confirmations: 0 });
      return send(res, 404, { error: 'tx no encontrada' });
    }

    if (req.method === 'GET' && (parts[0] === 'address' || parts[0] === 'utxos') && parts[1]) {
      const addr = parts[1];
      if (!isValidAddress(addr)) return send(res, 400, { error: 'direccion invalida' });
      const spendable = chain.spendableUtxos(addr);
      if (parts[0] === 'utxos') return send(res, 200, { address: addr, utxos: spendable });
      return send(res, 200, {
        address: addr,
        balance: chain.balanceOf(addr).toString(),
        spendable,
        history: chain.addressHistory(addr),
      });
    }

    if (req.method === 'GET' && parts[0] === 'mempool') {
      return send(res, 200, {
        size: mempool.size(),
        txs: mempool.all().map((e) => ({ txid: txidOf(e.tx), fee: e.fee.toString(), inputs: e.tx.inputs.length, outputs: e.tx.outputs.length })),
      });
    }

    if (req.method === 'GET' && parts[0] === 'peers') {
      return send(res, 200, {
        peers: [...peers].filter((p) => p.readyState === WebSocket.OPEN).map((p) => ({ height: p.meta?.height ?? null })),
      });
    }

    if (req.method === 'POST' && parts[0] === 'tx') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(body); } catch { return send(res, 400, { error: 'json invalido' }); }
        const tx = parsed.tx || parsed;
        const r = mempool.add(tx);
        if (!r.ok) return send(res, 400, { error: r.error });
        broadcast({ t: 'inv_tx', txid: r.txid });
        broadcast({ t: 'tx', tx });
        log(`tx ${r.txid.slice(0, 12)} recibida por API (fee ${r.fee})`);
        return send(res, 200, { accepted: true, txid: r.txid, fee: r.fee });
      });
      return;
    }

    return send(res, 404, { error: 'ruta desconocida' });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
});
server.listen(args.http, () => log(`API HTTP en http://localhost:${args.http}`));

process.on('SIGINT', () => { persist(); log('cerrando'); process.exit(0); });
