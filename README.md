# Gilt

Sealed-bid rate auctions for treasury loans on Cardano. A treasury borrows ADA
against its own token at a rate set by a commit-reveal, uniform-price auction
among lenders. Winning lots become transferable CIP-113 bond certificates built
on the ContractsLibrary, and solvency is enforced by locked collateral and a
permissionless default path.

**Team Bright Shadow, Mohammad Mudassir**

Status: work in progress. The protocol is specified in [`spec/gilt.md`](spec/gilt.md);
tooling notes are in [`spec/devx-notes.md`](spec/devx-notes.md). Deployed
addresses, results and a full overview are added at the end of the build.

Scaffolded with [cardano-init](https://github.com/input-output-hk/cardano-init).

## Architecture

```
gilt/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── devnet/                     # Yaci DevKit (TypeScript)
├── midnight/                   # Compact: optional borrower eligibility proof (Midnight add-on)
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

## Development

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

Gilt builds on IOG's [contracts-library](https://github.com/input-output-hk/contracts-library) v0.2.0 (Settings, the event-triggered-assets bond, smart wallet, DAO). The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Midnight eligibility add-on (optional)

`midnight/` holds a Compact contract that lets a borrower prove privately on
Midnight that it is a KYB-approved treasury with enough reserves. A disclosed
attestor, named in the Gilt Settings, relays the proof to Cardano as an
eligibility token (`off-chain/src/gilt/attestor.ts`). When Settings set
`require_attestation`, CreateAuction needs that token. The attestor is trusted.
Its only power is to gate auction creation, and it never touches funds. See
[`midnight/README.md`](midnight/README.md).

```bash
just build-midnight
just test-midnight
```

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. This project targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```

To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. Public networks also require a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`) — set it alongside `CARDANO_NETWORK` in `.env`.
