// Explorer de Juacoin. Vanilla JS. Pega a la API HTTP de un nodo y se refresca
// cada 2 segundos. Sin dependencias.

const COIN = 100_000_000n;
let base = localStorage.getItem('juacoin.node') || 'http://localhost:8801';
let timer = null;
let viewing = null; // null = home, si no un objeto describiendo el detalle

const $ = (s) => document.querySelector(s);

document.getElementById('nodeInput').value = base;

function fmt(units) {
  const u = BigInt(units);
  const ent = u / COIN;
  const dec = (u % COIN).toString().padStart(8, '0').replace(/0+$/, '');
  return dec ? `${ent}.${dec}` : `${ent}`;
}
function short(h, n = 12) { return h.length > n * 2 ? `${h.slice(0, n)}...${h.slice(-4)}` : h; }
function ago(ts) {
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}
function coinbaseTag(tx) {
  return tx && tx.inputs && tx.inputs[0] && tx.inputs[0].coinbase ? tx.inputs[0].coinbase : '';
}

async function api(pathname, opts) {
  const res = await fetch(base + pathname, opts);
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new Error(b.error || `HTTP ${res.status}`);
  }
  return res.json();
}

function setState(ok) {
  const d = $('#nodeState');
  d.className = 'dot ' + (ok ? 'ok' : 'bad');
}

async function refresh() {
  try {
    const [info, blocks, mem, peers] = await Promise.all([
      api('/info'),
      api('/blocks?limit=15'),
      api('/mempool'),
      api('/peers'),
    ]);
    setState(true);
    renderStats(info);
    $('#chainName').textContent = `${info.name} - dificultad ${info.difficulty}`;
    $('#peersLine').textContent = `nodo con ${info.peers} peers, ${info.knownBlocks} bloques conocidos${info.mining ? ', minando' : ''}`;
    renderBlocks(blocks.blocks);
    renderMempool(mem);
  } catch (e) {
    setState(false);
    $('#stats').innerHTML = `<div class="stat"><div class="k">sin conexion</div><div class="v"><small>${e.message}</small></div></div>`;
  }
}

function renderStats(info) {
  const cells = [
    ['altura', info.height],
    ['dificultad', info.difficulty],
    ['objetivo/bloque', info.blockTimeTarget + 's'],
    ['recompensa', `${fmt(info.reward)} <small>JUA</small>`],
    ['mempool', info.mempool],
    ['peers', info.peers],
    ['bits', `<small>${info.bits}</small>`],
  ];
  $('#stats').innerHTML = cells.map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
}

function renderBlocks(list) {
  const rows = list.map((b) => `
    <tr class="clickable" data-block="${b.height}">
      <td class="num">${b.height}</td>
      <td class="hash">${short(b.hash, 10)}</td>
      <td class="num">${b.txCount}</td>
      <td class="num muted">${ago(b.timestamp)}</td>
      <td class="num muted">${b.onActiveChain ? '' : 'rama'}</td>
    </tr>`).join('');
  $('#blocksTable').innerHTML = `<tbody>
    <tr><th class="num">#</th><th>hash</th><th class="num">txs</th><th class="num">hace</th><th></th></tr>
    ${rows}</tbody>`;
  $('#blocksTable').querySelectorAll('[data-block]').forEach((tr) => {
    tr.onclick = () => showBlock(tr.dataset.block);
  });
}

function renderMempool(mem) {
  $('#mempoolCount').textContent = mem.size;
  const t = $('#mempoolTable');
  if (!mem.size) { t.innerHTML = ''; $('#mempoolEmpty').hidden = false; return; }
  $('#mempoolEmpty').hidden = true;
  t.innerHTML = `<tbody>${mem.txs.map((x) => `
    <tr class="clickable" data-tx="${x.txid}">
      <td class="hash">${short(x.txid, 10)}</td>
      <td class="num muted">${x.inputs}in / ${x.outputs}out</td>
      <td class="num">fee ${fmt(x.fee)}</td>
    </tr>`).join('')}</tbody>`;
  t.querySelectorAll('[data-tx]').forEach((tr) => { tr.onclick = () => showTx(tr.dataset.tx); });
}

function txBlock(tx, id) {
  const cb = coinbaseTag(tx);
  const inputs = cb
    ? `<li>coinbase: ${cb}</li>`
    : tx.inputs.map((i) => `<li>${short(i.txid, 8)}:${i.vout}</li>`).join('');
  const outputs = tx.outputs.map((o) => `<li>${o.address} <span class="pos">+${fmt(o.value)}</span></li>`).join('');
  return `<div class="tx">
    <div class="txhead"><span class="hash">${id ? short(id, 14) : ''}</span><span class="muted">${cb ? 'coinbase' : tx.inputs.length + ' entradas'}</span></div>
    <div class="io">
      <div><h4>entradas</h4><ul>${inputs}</ul></div>
      <div><h4>salidas</h4><ul>${outputs}</ul></div>
    </div>
  </div>`;
}

async function showBlock(idOrHash) {
  try {
    const b = await api('/block/' + idOrHash);
    viewing = { type: 'block' };
    const d = $('#detail');
    d.innerHTML = `
      <div class="card">
        <h2>bloque ${b.height} ${b.onActiveChain ? '' : '(rama lateral)'}</h2>
        <div class="kv">
          <div>hash</div><div class="mono hash">${b.hash}</div>
          <div>bloque previo</div><div class="mono">${b.prevHash}</div>
          <div>merkle root</div><div class="mono">${b.merkleRoot}</div>
          <div>timestamp</div><div>${new Date(b.timestamp * 1000).toLocaleString()} (${b.timestamp})</div>
          <div>bits / nonce</div><div class="mono">0x${b.bits.toString(16)} / ${b.nonce}</div>
          <div>trabajo acumulado</div><div class="mono">${b.cumWork}</div>
          <div>transacciones</div><div>${b.txCount}</div>
        </div>
        ${b.txs.map((tx, i) => txBlock(tx, b.txids[i])).join('')}
      </div>`;
    swapToDetail();
  } catch (e) { flash(e.message); }
}

async function showTx(id) {
  try {
    const r = await api('/tx/' + id);
    viewing = { type: 'tx' };
    $('#detail').innerHTML = `
      <div class="card">
        <h2>transaccion - ${r.status}${r.confirmations != null ? ` (${r.confirmations} confirmaciones)` : ''}</h2>
        <div class="kv"><div>txid</div><div class="mono hash">${id}</div>
        ${r.height != null ? `<div>bloque</div><div>${r.height}</div>` : ''}</div>
        ${txBlock(r.tx, id)}
      </div>`;
    swapToDetail();
  } catch (e) { flash(e.message); }
}

async function showAddress(addr) {
  try {
    const a = await api('/address/' + addr);
    viewing = { type: 'address' };
    const hist = a.history.map((h) => `
      <tr class="clickable" data-tx="${h.txid}">
        <td class="num">${h.height}</td>
        <td class="hash">${short(h.txid, 10)}</td>
        <td>${h.coinbase ? 'mineria' : 'transferencia'}</td>
        <td class="num ${BigInt(h.net) >= 0n ? 'pos' : 'neg'}">${BigInt(h.net) >= 0n ? '+' : ''}${fmt(h.net)}</td>
      </tr>`).join('');
    $('#detail').innerHTML = `
      <div class="card">
        <h2>direccion</h2>
        <div class="kv">
          <div>direccion</div><div class="mono hash">${a.address}</div>
          <div>saldo</div><div class="mono">${fmt(a.balance)} JUA</div>
          <div>salidas gastables</div><div>${a.spendable.length}</div>
        </div>
        <table style="margin-top:14px">
          <tbody>
            <tr><th class="num">#</th><th>txid</th><th>tipo</th><th class="num">neto</th></tr>
            ${hist || '<tr><td colspan="4" class="muted">sin movimientos</td></tr>'}
          </tbody>
        </table>
      </div>`;
    $('#detail').querySelectorAll('[data-tx]').forEach((tr) => { tr.onclick = () => showTx(tr.dataset.tx); });
    swapToDetail();
  } catch (e) { flash(e.message); }
}

function swapToDetail() {
  $('#detail').hidden = false;
  $('#home').hidden = true;
  $('#clearBtn').hidden = false;
  window.scrollTo(0, 0);
}
function backHome() {
  viewing = null;
  $('#detail').hidden = true;
  $('#home').hidden = false;
  $('#clearBtn').hidden = true;
  $('#searchInput').value = '';
}
function flash(msg) {
  $('#detail').hidden = false;
  $('#home').hidden = true;
  $('#clearBtn').hidden = false;
  $('#detail').innerHTML = `<div class="card"><h2>nada que mostrar</h2><p class="muted">${msg}</p></div>`;
}

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#searchInput').value.trim();
  if (!q) return;
  if (/^\d+$/.test(q)) return showBlock(q);
  if (/^[0-9a-fA-F]{64}$/.test(q)) {
    return api('/block/' + q).then(() => showBlock(q)).catch(() => showTx(q));
  }
  return showAddress(q);
});
$('#clearBtn').addEventListener('click', backHome);

$('#nodeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  base = $('#nodeInput').value.trim().replace(/\/$/, '');
  localStorage.setItem('juacoin.node', base);
  backHome();
  refresh();
});

refresh();
timer = setInterval(() => { if (!viewing) refresh(); else refresh().catch(() => {}); }, 2000);
