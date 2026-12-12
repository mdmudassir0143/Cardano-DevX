# Midnight eligibility add-on (optional)

A borrower can prove privately on Midnight that it is an eligible treasury
(a KYB-approved member whose audited reserve is at least a threshold). A
disclosed attestor relays that proof to Cardano as an eligibility token. When
the Gilt Settings set `require_attestation`, CreateAuction needs that token.
With the flag off (the default), Gilt works without Midnight at all.

## Trust model

- **The attestor is trusted.** It is one key (or script), disclosed and named in
  the Gilt Settings `attestor` field. Gilt does not verify Midnight proofs on
  Cardano: it trusts the attestor to mint only for credentials the Midnight
  contract marked eligible.
- **Its only power is to gate auction creation.** The token is read by one
  check, CreateAuction (spec `spec/gilt.md` §4.2a). It decides who may open a
  loan request, nothing else.
- **It never touches funds.** The attestor does not sign, spend or receive
  anything in any Gilt script action. Bids, loans, coupons, collateral,
  defaults and payouts work the same with or without it, and a running loan
  does not depend on it.
- **What goes wrong if it misbehaves.** A dishonest or leaked attestor key can
  attest anyone (the gate opens), or refuse to attest (no new requests while
  `require_attestation` is on). Issued tokens cannot be revoked. Governance
  answers both through a Settings update: rotate `attestor` (old tokens stop
  working, because the token policy is derived from the attestor) or turn
  `require_attestation` off.
- **The KYB operator is trusted too**, on Midnight: it audits members off-chain
  and adds one leaf per approved member (`addMember`). The proof shows that the
  borrower owns some leaf with a reserve at or above the threshold. It does not
  show which leaf or the reserve.

## What is on each chain

| | Midnight (`contracts/eligibility.compact`) | Cardano |
| --- | --- | --- |
| State | `members` (historic Merkle tree of leaves), `nullifiers`, `eligible: Map<Bytes<28>, Boolean>`, `reserveThreshold`, `operatorPk` | Settings `attestor`, `require_attestation` |
| Private | member secret key, audited reserve, which leaf | nothing |
| Public | the Merkle root used, a nullifier, the Cardano credential hash | the eligibility token |

- **Leaf** = `persistentHash(Leaf { "gilt:kyb:leaf", publicKey(sk), reserve })`.
- **`attest(credential, isScript)`** proves leaf membership (`checkRoot`) and
  `reserve >= reserveThreshold`, spends a nullifier (one attestation per
  member) and inserts the Cardano credential hash into `eligible`.
- **Token** (minted by `off-chain/src/gilt/attestor.ts`): the policy is the
  native script `sig(attestor key)`, the name is the credential hash, and the
  quantity is 1. It is sent to the credential's enterprise address. CreateAuction
  checks the policy and the name against Settings and Terms, and requires the
  token in a **spent** input. The token is not burned: it returns to the
  borrower as change and can be reused.

## The attestor

`off-chain/src/gilt/attestor.ts`, exported from the `gilt-off-chain` package:

- `midnightIndexer(url)` reads the contract's latest action from the Midnight
  indexer GraphQL API v4. Example: `https://indexer.preprod.midnight.network/api/v4/graphql`,
  query `contractAction(address)`.
- `attestorPass(cfg, state)` mints only for a **verified proof event**: a
  `ContractCall`/`ContractDeploy` of the configured contract address in a
  transaction whose `transactionResult.status` is `SUCCESS`. Midnight nodes
  verify the ZK proof before they apply a call. The attestor then decodes the
  state and mints once per new, well-formed credential. Any other action is
  skipped and nothing is minted: a failed or partial transaction, another
  contract, a `ContractUpdate` (the maintenance authority may have changed the
  verifier keys), or a state or credential that does not decode. A failed
  submission is retried on the next pass.
- `checkSettingsAttestor(d, keyHash)` refuses to start if the Settings do not
  name this key.
- The state decoder is injected. `src/decode.ts` here (`eligibleFromStateHex`)
  uses `@midnight-ntwrk/compact-runtime` to deserialize the indexer's `state`
  hex. This keeps the Cardano package free of Midnight dependencies.

## Build and test

Toolchain: Compact CLI 0.5.3, Compact toolchain **0.37.0** (language 0.29.0,
`@midnight-ntwrk/compact-runtime` 0.22.0). This is what the Midnight docs list
for the ledger-9 networks (Mainnet, Preview, Preprod) since 4 Dec 2026.

```bash
# Install the Compact CLI and pin the toolchain. COMPACT_NO_MODIFY_PATH leaves
# your shell profile alone; the CLI then lives in COMPACT_INSTALL_DIR.
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh \
  | COMPACT_NO_MODIFY_PATH=1 COMPACT_INSTALL_DIR="$HOME/.compact-cli" sh
~/.compact-cli/compact update 0.37.0

just -f midnight/Justfile build   # compact compile -> contracts/managed/eligibility (circuits, keys, JS)
just -f midnight/Justfile test    # runs the compiled circuits locally (compact-runtime, no network)
```

Without the `compact` CLI, `build` and `test` print a skip notice and succeed.
`contracts/managed/` is build output and is not committed (the proving keys are
about 30 MB).

The tests in `src/eligibility.test.ts` run the compiled contract's circuits in
JavaScript. They are the same logic the ZK circuits enforce, but no proof is
generated or verified. The cases: a member attests; below-threshold, wrong
reserve, non-member and double attestation are refused; only the operator adds
members; the indexer-style state hex decodes.

## Not done

- **No live Midnight deployment.** Deploying and proving need a Midnight wallet
  with DUST, a proof server (`midnightntwrk/proof-server:9.0.2`, Docker) and
  Midnight.js 6. None of these is part of this repo's test run. The devnet
  scenario `off-chain/src/e2e/s11_attested.integration.test.ts` mocks the
  Midnight indexer and runs the Cardano side for real.
- **`@meshsdk/midnight-setup` is not used.** Its latest release (1.9.0-beta.98)
  pins `@midnight-ntwrk/midnight-js-*` 2.0.2 and `compact-runtime` ^0.8.1. That
  predates ledger 9, which every public Midnight network now runs.
- Binding the proof to the Cardano credential's owner (for example, a Cardano
  signature checked in the circuit) is out of scope. A member chooses which
  credential to attest, once.
