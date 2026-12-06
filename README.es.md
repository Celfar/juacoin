[Read in English](README.md)

# Juacoin

Una blockchain chica pero de verdad, hecha para aprender cómo funciona una criptomoneda por dentro: prueba de trabajo, ajuste de dificultad, red entre nodos, billeteras con firma ECDSA, modelo UTXO y un explorador web. Node.js, con `ws` como única dependencia.

**Las monedas no valen nada.** Es un banco de pruebas local. No hay venta de tokens, no cotiza en ningún lado y nunca tiene que haber plata real de por medio. No es consejo financiero.

## Qué trae

- Núcleo (`src/`): bloques encadenados con raíz de Merkle, hash sha256d, dificultad en el formato compacto de Bitcoin (nBits) y modelo UTXO.
- Minado: la recompensa se reduce a la mitad cada 50 bloques; la dificultad se reajusta cada 10 bloques apuntando a un bloque cada 10 segundos.
- Red entre nodos (`src/node.js`): los nodos hablan por WebSocket, se pasan bloques y transacciones, se sincronizan al arrancar y resuelven las bifurcaciones quedándose con la cadena de más trabajo acumulado. Cada nodo rechaza por su cuenta los bloques inválidos y los dobles gastos.
- Billetera (`src/wallet.js`): crear billetera, ver saldo, mandar, ver historial, contra cualquier nodo.
- Explorador (`explorer/`): una página que se actualiza sola con altura, dificultad, últimos bloques, detalle de bloque y de transacción, y saldo por dirección.

## Requisitos

Node.js 20 o más nuevo (probado con 25).

## Arranque rápido

```bash
npm install
node scripts/devnet.js
```

Eso levanta tres nodos locales enlazados (A y C minan, B solo mira) y el explorador:

- Explorador: http://localhost:8080
- Nodo A: http://localhost:8801 (mina para la billetera `devnet-a`)
- Nodo B: http://localhost:8802
- Nodo C: http://localhost:8803 (mina para la billetera `devnet-b`)

Las billeteras `devnet-a` y `devnet-b` se crean solas la primera vez en `data/wallets/`. Esa carpeta guarda claves privadas y git la ignora.

## Prueba del núcleo sin red

```bash
node scripts/selftest.js
```

Mina unos bloques en memoria, hace una transferencia con vuelto y después intenta un doble gasto y una transacción firmada por otra persona, para mostrar que la cadena rechaza las dos. Tarda alrededor de un minuto porque mina de verdad.

`node scripts/supply.js` muestra el total de monedas que van a existir con las reglas actuales.

## Billetera

```bash
node src/wallet.js new alice
node src/wallet.js address alice
node src/wallet.js balance devnet-a --node http://localhost:8801
node src/wallet.js send --from devnet-a --to <DIRECCION> --amount 12.5 --fee 0.02
node src/wallet.js history devnet-a
```

Lo que gana el minero (la salida coinbase) no se puede gastar hasta que tenga 5 bloques encima, así que `devnet-a` recién tiene saldo para gastar después de unos bloques.

## Un nodo suelto

```bash
node src/node.js --http 8801 --p2p 9801 --name A --mine --miner-address <DIRECCION>
node src/node.js --http 8802 --p2p 9802 --name B --peers localhost:9801
```

Opciones: `--http` (puerto de la API), `--p2p` (puerto WebSocket), `--peers host:puerto,host:puerto`, `--mine`, `--miner-address`, `--name`, `--data <carpeta>`.

## Entre varias computadoras

Todos tienen que correr **el mismo código**: un cambio en `shared/constants.js` arma otra cadena que no se entiende con las demás.

1. Cada persona hace `npm install`.
2. El nodo semilla arranca y comparte su IP y su puerto P2P:
   ```bash
   node scripts/peer.js alice
   ```
3. Cada persona se suma apuntando a ese nodo (esto le crea la billetera y la pone a minar):
   ```bash
   node scripts/peer.js bob 192.168.1.40:9801
   ```
   `peer.js` lee `HTTP`, `P2P` y `MINE` de las variables de entorno (ver `.env.example`). Con `MINE=0` el nodo solo mira.

La red entre nodos usa WebSocket sin cifrar. Los bloques y las transacciones son públicos y van firmados, pero recomendamos una red local o una VPN (Tailscale anda bien) antes que abrir puertos a internet. También se puede pasar un nodo con una dirección `wss://` completa si se le pone un proxy con TLS adelante.

## API HTTP del nodo

| Ruta | Qué devuelve |
|---|---|
| `GET /info` | altura, dificultad, objetivo, recompensa, nodos conectados, mempool |
| `GET /blocks?from=&limit=` | bloques de la cadena activa |
| `GET /block/:hashOAltura` | un bloque con sus transacciones |
| `GET /tx/:txid` | una transacción (confirmada o en el mempool) |
| `GET /address/:dir` | saldo, salidas para gastar e historial |
| `GET /utxos/:dir` | salidas para gastar (la usa la billetera) |
| `GET /mempool` | transacciones esperando |
| `GET /peers` | nodos conectados |
| `POST /tx` | cuerpo `{ "tx": {...} }`, mete una transacción firmada al mempool y la reparte |

La API manda CORS abierto para que la lea el explorador, y el nodo escucha en todas las interfaces de red. Está pensada para una red local o una VPN.

## Cómo se decide la cadena "verdadera"

Cada nodo guarda todos los bloques que ve, incluidas las ramas laterales. La cadena activa es la de más **trabajo acumulado** (la suma de la dificultad de cada bloque), no la más larga. Cuando llega un bloque de otra rama que la vuelve la más pesada, el nodo reproduce esa rama desde el génesis validando cada transacción (firmas, que la salida exista y no esté gastada, madurez de la coinbase, que la coinbase no se pague de más) y recién ahí cambia de punta. Si algo no valida, el bloque se descarta y la punta no se mueve.

## Para experimentar

- Dificultad: mirala subir y bajar cada 10 bloques en el explorador. Cambiá `BLOCK_TIME_TARGET` o `RETARGET_INTERVAL` en `shared/constants.js`.
- Bifurcaciones: frená el nodo B un rato, o desconectá C de A y dejá que crezcan las dos ramas. Al reconectarse, todos los nodos saltan a la rama más pesada.
- Doble gasto: armá dos transacciones que gasten la misma salida y mandalas a nodos distintos. Solo una queda en la cadena.
- Reducción de la recompensa: con `HALVING_INTERVAL` en 50, la recompensa baja de 50 a 25 en el bloque 50.
- Un nodo que miente: cambiá `src/node.js` para que mande un bloque cuya coinbase se paga de más, y mirá cómo los otros nodos lo rechazan.

## Reglas de la red

Todas en `shared/constants.js`:

- 1 JUA = 100.000.000 unidades mínimas
- un bloque cada 10 segundos, reajuste cada 10 bloques
- recompensa inicial 50 JUA, mitad cada 50 bloques
- la coinbase se puede gastar después de 5 bloques
- génesis sin prueba de trabajo, igual en todos los nodos

## Mapa del código

| Archivo | Qué hace |
|---|---|
| `shared/constants.js` | Reglas de consenso y génesis. |
| `src/sha.js`, `src/keys.js`, `src/address.js` | Hashes, claves y firmas secp256k1 con `node:crypto`, direcciones base58check. |
| `src/transaction.js`, `src/block.js`, `src/pow.js` | Transacciones, bloques con raíz de Merkle, nBits y reajuste. |
| `src/chain.js` | Almacén de bloques, conjunto UTXO, validación y cambio de rama por trabajo acumulado. |
| `src/mempool.js` | Transacciones pendientes. |
| `src/node.js` | Nodo: red, minado y API HTTP. |
| `src/wallet.js` | Billetera de línea de comandos. |
| `scripts/` | devnet, peer, selftest, supply y el servidor del explorador. |
| `explorer/` | Explorador web. |

## Licencia

MIT. Ver [LICENSE](LICENSE).

## Contacto

Hecho por Celfar, Resistencia, Argentina. https://celfar.com.ar
