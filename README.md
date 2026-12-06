[Leer en español](README.es.md)

# Juacoin

A small but real blockchain built to learn how a cryptocurrency works inside: proof of work, difficulty adjustment, a peer to peer network, ECDSA wallets, the UTXO model and a web explorer. Node.js, with `ws` as its only dependency.

**The coins are worth nothing.** This is a local test bench. There is no token sale, no exchange listing and there should never be real money involved. Not financial advice.

## What it has

- Core (`src/`): chained blocks with a Merkle root, sha256d hashes, difficulty in Bitcoin's compact format (nBits) and the UTXO model.
- Mining: reward halves every 50 blocks; difficulty readjusts every 10 blocks aiming at one block every 10 seconds.
- P2P network (`src/node.js`): nodes talk over WebSocket, relay blocks and transactions, sync on startup and settle forks by keeping the chain with the most accumulated work. Each node rejects invalid blocks and double spends on its own.
- Wallet (`src/wallet.js`): create a wallet, check balance, send, see history, against any node.
- Explorer (`explorer/`): a page that refreshes by itself with height, difficulty, latest blocks, block and transaction detail, and balance per address.

## Requirements

Node.js 20 or newer (tested with 25).

## Quick start

```bash
npm install
node scripts/devnet.js
```

That starts three linked local nodes (A and C mine, B only watches) plus the explorer:

- Explorer: http://localhost:8080
- Node A: http://localhost:8801 (mines to wallet `devnet-a`)
- Node B: http://localhost:8802
- Node C: http://localhost:8803 (mines to wallet `devnet-b`)

The `devnet-a` and `devnet-b` wallets are created on first run in `data/wallets/`. That folder holds private keys and is ignored by git.

## Core test without the network

```bash
node scripts/selftest.js
```

Mines a few blocks in memory, makes a transfer with change, and then tries a double spend and a transaction signed by someone else to show the chain rejects both. It takes about a minute because it really mines.

`node scripts/supply.js` prints the total supply that the current rules will ever issue.

## Wallet

```bash
node src/wallet.js new alice
node src/wallet.js address alice
node src/wallet.js balance devnet-a --node http://localhost:8801
node src/wallet.js send --from devnet-a --to <ADDR> --amount 12.5 --fee 0.02
node src/wallet.js history devnet-a
```

A coinbase output (the miner's reward) cannot be spent until it has 5 blocks on top, so `devnet-a` has spendable balance only after a few blocks.

## A single node

```bash
node src/node.js --http 8801 --p2p 9801 --name A --mine --miner-address <ADDR>
node src/node.js --http 8802 --p2p 9802 --name B --peers localhost:9801
```

Options: `--http` (API port), `--p2p` (WebSocket port), `--peers host:port,host:port`, `--mine`, `--miner-address`, `--name`, `--data <folder>`.

## Across several machines

Everyone has to run the **same code**: a change in `shared/constants.js` creates a different chain that cannot talk to the others.

1. Each person runs `npm install`.
2. The seed node starts and shares its IP and P2P port:
   ```bash
   node scripts/peer.js alice
   ```
3. Each other person joins pointing at it (this creates their wallet and starts mining):
   ```bash
   node scripts/peer.js bob 192.168.1.40:9801
   ```
   `peer.js` reads `HTTP`, `P2P` and `MINE` from the environment (see `.env.example`). `MINE=0` runs a node that only watches.

P2P traffic is plain WebSocket. Blocks and transactions are public and signed, but we recommend a LAN or a VPN (Tailscale works well) rather than opening ports to the internet. A peer can also be given with a full `wss://` address if you put a TLS proxy in front of a node.

## Node HTTP API

| Route | Returns |
|---|---|
| `GET /info` | height, difficulty, target, reward, peers, mempool |
| `GET /blocks?from=&limit=` | blocks of the active chain |
| `GET /block/:hashOrHeight` | one block with its transactions |
| `GET /tx/:txid` | one transaction (confirmed or in the mempool) |
| `GET /address/:addr` | balance, spendable outputs and history |
| `GET /utxos/:addr` | spendable outputs (used by the wallet) |
| `GET /mempool` | pending transactions |
| `GET /peers` | connected nodes |
| `POST /tx` | body `{ "tx": {...} }`, adds a signed transaction to the mempool and relays it |

The API sends open CORS so the explorer can read it, and the node listens on every network interface. It is meant for a local network or a VPN.

## How the "true" chain is chosen

Each node stores every block it sees, side branches included. The active chain is the one with the most **accumulated work** (sum of each block's difficulty), not the longest one. When a block from another branch makes it the heaviest, the node replays that branch from genesis validating every transaction (signatures, output exists and is unspent, coinbase maturity, coinbase does not overpay) and only then moves its tip. If anything fails, the block is dropped and the tip stays.

## Things to try

- Difficulty: watch it go up and down every 10 blocks in the explorer. Change `BLOCK_TIME_TARGET` or `RETARGET_INTERVAL` in `shared/constants.js`.
- Forks and reorgs: stop node B for a while, or disconnect C from A and let both branches grow. When they reconnect, every node jumps to the heavier branch.
- Double spend: build two transactions that spend the same output and send them to different nodes. Only one ends up in the chain.
- Halving: with `HALVING_INTERVAL` at 50, the reward drops from 50 to 25 at block 50.
- A lying node: change `src/node.js` so it sends a block whose coinbase overpays, and watch the other nodes reject it.

## Network rules

All in `shared/constants.js`:

- 1 JUA = 100,000,000 base units
- one block every 10 seconds, retarget every 10 blocks
- initial reward 50 JUA, halving every 50 blocks
- coinbase spendable after 5 blocks
- genesis without proof of work, identical on every node

## Code map

| File | Role |
|---|---|
| `shared/constants.js` | Consensus rules and genesis. |
| `src/sha.js`, `src/keys.js`, `src/address.js` | Hashes, secp256k1 keys and signatures with `node:crypto`, base58check addresses. |
| `src/transaction.js`, `src/block.js`, `src/pow.js` | Transactions, blocks with Merkle root, nBits and retarget. |
| `src/chain.js` | Block store, UTXO set, validation and reorg by accumulated work. |
| `src/mempool.js` | Pending transactions. |
| `src/node.js` | Node: P2P, mining loop and HTTP API. |
| `src/wallet.js` | Command line wallet. |
| `scripts/` | devnet, peer, selftest, supply and the explorer's static server. |
| `explorer/` | Web explorer. |

## License

MIT. See [LICENSE](LICENSE).

## Contact

Built by Celfar, Resistencia, Argentina. https://celfar.com.ar
