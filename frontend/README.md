# Gilt frontend

Vite + React + Tailwind v4. `just frontend` (repo root) starts the dev server; without a deployment it runs in fixture mode with an "Example data" badge. See `.env.example` for configuration.

Decision: wallet connection is a small CIP-30 context (`src/lib/wallet-context.tsx`) instead of `@meshsdk/react`. It keeps Mesh out of the landing route and the shell; transaction routes wrap the enabled API with `walletFromBrowser` from `gilt-off-chain/browser` inside their own lazy chunks.

Registry components are listed in `src/components/REGISTRY.md`.
