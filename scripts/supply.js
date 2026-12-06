// Cuenta cuantas monedas se van a emitir en total con las reglas actuales.
import { blockReward, COIN, HALVING_INTERVAL, INITIAL_REWARD } from '../shared/constants.js';

let total = 1n; // el genesis pone 1 unidad
let h = 1;
let lastNonZero = 0;
while (h < 10_000_000) {
  const r = blockReward(h);
  if (r === 0n) break;
  total += r;
  lastNonZero = h;
  h++;
}

const jua = (u) => (Number(u) / 1e8);
console.log(`recompensa inicial: ${jua(INITIAL_REWARD)} JUA, halving cada ${HALVING_INTERVAL} bloques`);
console.log(`ultimo bloque con recompensa > 0: ${lastNonZero}`);
console.log(`a 10 s/bloque eso es a las ~${(lastNonZero * 10 / 3600).toFixed(1)} h de arrancar`);
console.log(`SUPPLY TOTAL: ${(total / COIN)}.${(total % COIN).toString().padStart(8, '0')} JUA`);
console.log('\nrecompensa por tramo:');
for (const era of [0, 1, 2, 3, 4, 5, 6, 8, 10, 15]) {
  console.log(`  desde bloque ${String(era * HALVING_INTERVAL).padStart(4)}: ${jua(blockReward(era * HALVING_INTERVAL))} JUA`);
}
