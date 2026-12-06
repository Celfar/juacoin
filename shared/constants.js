// Parametros de la red Juacoin.
// Todo lo que define "las reglas" del experimento esta aca. Si cambias algo,
// cambialo en todos los nodos: si dos nodos no comparten estos valores no van a
// poder ponerse de acuerdo sobre la cadena.

export const COIN = 100_000_000n;        // 1 JUA = 100.000.000 unidades minimas (8 decimales)
export const SYMBOL = 'JUA';
export const NAME = 'Juacoin';

// Ritmo de la cadena. 10 segundos por bloque es rapido a proposito, para que
// puedas ver la mineria y la dificultad moverse en minutos y no en dias.
export const BLOCK_TIME_TARGET = 10;     // segundos que deberia tardar un bloque
export const RETARGET_INTERVAL = 10;     // cada cuantos bloques se reajusta la dificultad
export const MAX_RETARGET_FACTOR = 4;    // la dificultad no puede multiplicarse ni dividirse por mas de esto de una

// Dificultad inicial en formato compacto (nBits), igual que Bitcoin.
// 0x1e0fffff es facil: una notebook encuentra un bloque en unos segundos.
export const INITIAL_BITS = 0x1e0fffff;
// Techo de facilidad: la dificultad nunca baja de aca.
export const POW_LIMIT_BITS = 0x1f00ffff;

// Emision. Recompensa inicial y halving (se parte al medio cada X bloques).
export const INITIAL_REWARD = 50n * COIN;
export const HALVING_INTERVAL = 50;      // bloques
export const MAX_HALVINGS = 64;          // despues de esto la recompensa es 0

// Una salida de coinbase (lo que gana el minero) no se puede gastar hasta que
// tenga esta cantidad de bloques encima. Evita que un reorg te deje gastando
// plata que despues no existe.
export const COINBASE_MATURITY = 5;

// Limites de un bloque
export const MAX_BLOCK_TXS = 500;

// Genesis: el primer bloque. Se construye igual en todos los nodos a partir de
// estas constantes, asi que todos llegan al mismo hash. No se le exige PoW.
export const GENESIS_TIMESTAMP = 1_750_000_000;
export const GENESIS_MESSAGE = 'Juacoin nace como experimento, no como promesa';
export const GENESIS_PREV_HASH = '0'.repeat(64);

// Byte de version para las direcciones (define con que letra empiezan).
export const ADDRESS_VERSION = 0x2d;

// Direccion "quemada": nadie tiene la clave. La usa el genesis.
export const BURN_HASH160 = '00'.repeat(20);

// Version de protocolo P2P. Si cambia el formato de los mensajes, subila.
export const PROTOCOL_VERSION = 1;

// Cuanto vale la recompensa en un bloque de una altura dada.
export function blockReward(height) {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= MAX_HALVINGS) return 0n;
  return INITIAL_REWARD >> BigInt(halvings);
}
