// Prueba rapida del nucleo sin red: mina algunos bloques, hace una transferencia,
// intenta un doble gasto y revisa que la cadena lo rechace.
import { Blockchain } from '../src/chain.js';
import { Mempool } from '../src/mempool.js';
import { buildBlock, blockHash } from '../src/block.js';
import { buildCoinbase, signInput, txid as txidOf } from '../src/transaction.js';
import { meetsTarget } from '../src/pow.js';
import { generateKeyPair } from '../src/keys.js';
import { publicHexToAddress } from '../src/address.js';
import { blockReward, COINBASE_MATURITY, COIN } from '../shared/constants.js';

function mineOn(chain, minerAddr, extraTxs = []) {
  const height = chain.height() + 1;
  const tip = chain.tipRecord();
  const cb = buildCoinbase(height, minerAddr, blockReward(height), 'test');
  const block = buildBlock({
    prevHash: chain.tipHash,
    txs: [cb, ...extraTxs],
    bits: chain.expectedBitsForChildOf(tip),
    timestamp: tip.block.header.timestamp + 1,
  });
  while (!meetsTarget(blockHash(block), block.header.bits)) block.header.nonce++;
  const r = chain.addBlock(block);
  if (r.status !== 'connected' && r.status !== 'reorg') throw new Error('no conecto: ' + (r.reason || r.status));
  return r;
}

const chain = new Blockchain();
const mem = new Mempool(chain);

const A = generateKeyPair(); A.address = publicHexToAddress(A.publicHex);
const B = generateKeyPair(); B.address = publicHexToAddress(B.publicHex);

console.log('genesis hash', chain.tipHash.slice(0, 16), 'altura', chain.height());

for (let i = 0; i < COINBASE_MATURITY + 2; i++) mineOn(chain, A.address);
console.log('mine', chain.height(), 'bloques ->', 'saldo A', chain.balanceOf(A.address).toString(), '(', Number(chain.balanceOf(A.address) / COIN), 'JUA )');

// A -> B  10 JUA
const utxos = chain.spendableUtxos(A.address);
const spend = utxos[0];
const tx = {
  version: 1, locktime: 0,
  inputs: [{ txid: spend.txid, vout: spend.vout }],
  outputs: [
    { address: B.address, value: (10n * COIN).toString() },
    { address: A.address, value: (BigInt(spend.value) - 10n * COIN - 1000n).toString() },
  ],
};
signInput(tx, 0, A.privatePem, A.publicHex);
console.log('mempool add:', mem.add(tx));

mineOn(chain, A.address, mem.pickForBlock(10));
mem.refresh([txidOf(tx)]);
console.log('tras confirmar -> saldo B', Number(chain.balanceOf(B.address) / COIN), 'JUA, saldo A', Number(chain.balanceOf(A.address) / COIN), 'JUA');

// doble gasto: intentar gastar de nuevo la misma salida ya gastada
const evil = {
  version: 1, locktime: 0,
  inputs: [{ txid: spend.txid, vout: spend.vout }],
  outputs: [{ address: B.address, value: (5n * COIN).toString() }],
};
signInput(evil, 0, A.privatePem, A.publicHex);
console.log('doble gasto al mempool (deberia fallar):', mem.add(evil));

// intentar meterlo a la fuerza en un bloque
try {
  const height = chain.height() + 1;
  const cb = buildCoinbase(height, A.address, blockReward(height), 'evil');
  const block = buildBlock({ prevHash: chain.tipHash, txs: [cb, evil], bits: chain.expectedBitsForChildOf(chain.tipRecord()), timestamp: chain.tipRecord().block.header.timestamp + 1 });
  while (!meetsTarget(blockHash(block), block.header.bits)) block.header.nonce++;
  const r = chain.addBlock(block);
  console.log('bloque con doble gasto -> status', r.status, r.reason || '');
} catch (e) { console.log('rechazado:', e.message); }

// firma ajena: B intenta gastar una salida de A
const stealUtxo = chain.spendableUtxos(A.address)[0];
const steal = { version: 1, locktime: 0, inputs: [{ txid: stealUtxo.txid, vout: stealUtxo.vout }], outputs: [{ address: B.address, value: (1n * COIN).toString() }] };
signInput(steal, 0, B.privatePem, B.publicHex);
console.log('robo con firma ajena (deberia fallar):', mem.add(steal));

console.log('\nOK: altura final', chain.height(), 'trabajo acumulado', chain.tipRecord().cumWork.toString());
