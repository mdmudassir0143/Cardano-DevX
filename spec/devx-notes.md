# Developer-experience notes

Tooling friction hit while building Gilt on cardano-init v0.6.1
(Aiken + MeshJS + Yaci DevKit) and the ContractsLibrary. Each entry gives the
symptom, the workaround we used, and what would have saved the time.

## Yaci DevKit downloader times out

- **Symptom.** The first `devnet dev` / `just test-integration` downloads the
  cardano-node, Yaci components and configs on demand. On a slow link the
  downloader times out and leaves a partial `~/.yaci-cli`.
- **Workaround.** Fetch the release archives by hand, serve them from a local
  mirror, and point the downloader at it; keep the unpacked components in
  `~/.yaci-cli` so later runs are offline.
- **Would help.** A retry with resume, a documented checksum list, and an
  offline mode that fails fast when components are missing.

## Intel-only cardano-node needs Rosetta

- **Symptom.** The node binary fetched for devnet is x86-64 only. On Apple
  silicon it fails to start with no hint about the architecture.
- **Workaround.** Install Rosetta (`softwareupdate --install-rosetta`) and run
  the devnet under it.
- **Would help.** A check in the devnet recipe that names the architecture and
  the fix, or an arm64 build.

## System npm needs root

- **Symptom.** `npm install -g` fails with permission errors against the system
  prefix; scaffolding and the Aiken/Just toolchain expect globally installed
  binaries.
- **Workaround.** Use a user-level prefix (`~/.npm-global`) and put it on
  `PATH` together with `~/.aiken/bin`; leave the global npm configuration
  alone. Every recipe in this project assumes that `PATH`.
- **Would help.** Project-local tool installs (`npx`/`node_modules/.bin`) for
  everything the Justfile calls.

## Scaffold pins an older library than the SDK

- **Symptom.** cardano-init pins `contracts-library-aiken` **v0.1.0** while the
  `@contracts-library/meshjs` package it installs is **0.2.0**. The two are
  documented to move together (the off-chain package ships the Settings
  validator the on-chain code reads), so the scaffold starts out mismatched.
- **Workaround.** Bump `on-chain/aiken.toml` to `v0.2.0` before writing any
  code. The shipped gift-card example and its tests still compile and pass
  against v0.2.0 (7 checks, 0 errors).
- **Would help.** The scaffold should pin the Aiken library to the version of
  the SDK it installs, and a check should flag a mismatch.

## CIP-113 core deploy is not in the npm package

- **Symptom.** The bond needs the CIP-113 core (registry, PLB, issuance
  template) on the chain it runs on, but `@contracts-library/meshjs` ships the
  Settings validator only. The deploy harness that publishes the core lives in
  the library's e2e sources, not in the package.
- **Workaround.** Vendor the harness (`blueprint`, `scripts`, `deploy`,
  `template`, `data`) from the library repository at a pinned commit, and
  deploy the core ourselves on devnet and preprod.
- **Would help.** Publish the deploy helpers in the package, or publish the
  core's addresses and policy IDs per network.
