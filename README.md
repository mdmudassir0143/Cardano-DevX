<div align="center">

# Gilt

### Sealed-bid rate auctions for treasury loans on Cardano

**Team Bright Shadow · Mohammad Mudassir**

[![Cardano](https://img.shields.io/badge/Cardano-preprod-0033AD?logo=cardano&logoColor=white)](deploy/preprod.json)
[![Aiken](https://img.shields.io/badge/on--chain-Aiken-8B5CF6)](on-chain/)
[![MeshJS](https://img.shields.io/badge/off--chain-MeshJS-1E293B)](off-chain/)
[![React](https://img.shields.io/badge/frontend-Vite%20%2B%20React-61DAFB?logo=react&logoColor=black)](frontend/)
[![CIP-113](https://img.shields.io/badge/certificates-CIP--113-C9A227)](spec/gilt.md)
[![Status](https://img.shields.io/badge/status-hackathon%20%C2%B7%20unaudited-orange)](#security-notes)

[How it works](#how-a-sealed-bid-auction-works) ·
[Architecture](#architecture) ·
[Run it](#run-it) ·
[Preprod deployment](#preprod-deployment) ·
[Live demo](#live-demo-loan-on-preprod) ·
[Spec](spec/gilt.md)

<img src="pitch/img/F4-cleared-1440.png" alt="A cleared Gilt auction: the order book cleared at 7.25% for 4 lots" width="900">

</div>

---

A treasury (a project or a DAO) borrows ADA against its own native token. The
rate is not set by the borrower or by a pool curve: lenders place **sealed bids**
in a commit-reveal, **uniform-price auction**, and every winning lot is funded at
one clearing rate. Each funded lot becomes a transferable **CIP-113 certificate**,
a fork of the ContractsLibrary event-triggered-assets bond.

Solvency is enforced rather than assumed: the borrower's collateral is locked in
the loan, repayment follows a fixed schedule, and anyone can trigger default when
a payment is missed, after which certificate holders recover the collateral pro
rata.

> [!IMPORTANT]
> No operator decides the clearing rate, the winner set or the default.

<table>
<tr>
<td width="33%" valign="top">

**🔒 Sealed bids**<br>
Bids are hashes on chain. No one, including the borrower, sees a rate before the
deadline.

</td>
<td width="33%" valign="top">

**⚖️ One clearing rate**<br>
The lowest rate that fills the loan applies to every winning lot, computed on
chain from a histogram.

</td>
<td width="33%" valign="top">

**🛡️ Enforced solvency**<br>
Escrowed collateral, a fixed schedule and a permissionless default path with
pro-rata recovery.

</td>
</tr>
</table>

## How a sealed-bid auction works

```mermaid
flowchart LR
    A[1 · Create<br/>lock collateral] --> B[2 · Commit<br/>hashed bids]
    B --> C[3 · Reveal<br/>rate histogram]
    C --> D{4 · Close<br/>target reached?}
    D -- yes --> E[5 · Fund<br/>certificates issued]
    D -- no --> R[Refund everything]
    E --> F[6 · Repay and settle<br/>coupons, graduation]
    F -. missed payment .-> G[Default<br/>pro-rata recovery]
```

1. **Create.** The borrower locks collateral and publishes the terms: lot size,
   target and minimum number of lots, maximum rate, payment interval, number of
   periods and the three deadlines. An optional display name is attached as a
   CIP-20 message.
2. **Commit.** A lender places one bid per lot. Each bid is a UTxO holding the
   lot plus 2 ADA and a datum with only a hash of the bid:
   `blake2b_256(cbor(loan_id, rate_bps, salt, owner))`. The salt is 32 secret
   bytes, so a rate cannot be guessed from the hash, and every bid is the same
   size, so the amount reveals nothing. Bids can only be placed before the
   commit deadline.
3. **Reveal.** After the commit deadline each lender opens its bids. The reveal
   is recorded in a rate histogram on the auction UTxO. A bid that is never
   revealed pays a penalty to the borrower, which makes bidding at many rates
   and revealing only the best one costly.
4. **Close.** After the reveal deadline anyone closes the auction. The clearing
   rate is the lowest rate whose cumulative lots reach the target, computed on
   chain from the histogram alone. With too few lots the auction fails and
   everything is refunded. Ties at the margin go to the earlier revealer.
5. **Fund.** Anyone (a keeper, or the lender) funds each winning bid: the lot is
   paid to the borrower and the lender receives a certificate. Losing bids are
   refunded.
6. **Repay and settle.** The borrower repays into the loan's vault. Holders claim
   coupon tokens each period and burn them to redeem ADA; the final certificate
   graduates for the principal. If a scheduled payment is missed past the grace
   period, anyone can trigger default and the collateral is recovered pro rata.

📖 The full protocol, state model and invariants are in [`spec/gilt.md`](spec/gilt.md).

## Architecture

```
gilt/
├── on-chain/    Aiken validators: auction, bid, collateral, gilt_bond (certificate,
│                coupon, vault), manifest, adapters (smart-wallet and DAO borrowers)
├── off-chain/   MeshJS transaction builders, keeper crank, deploy and CLI (gilt-off-chain)
├── frontend/    Vite + React app: auctions, borrow flow, bidding with browser-held salts
├── devnet/      Yaci DevKit integration tests (11 end-to-end scenarios)
├── midnight/    Compact contract: optional private borrower eligibility proof
├── blueprint/   CIP-57 blueprint produced by the on-chain build
├── deploy/      Deployment records (preprod.json) and the live demo record
└── spec/        Protocol specification and developer-experience notes
```

Every script is deployed once. A one-shot manifest UTxO holds all script
hashes, and a loan is a set of NFT-tagged UTxOs keyed by `loan_id`. Protocol
parameters live in a library `settings_typed` instance. The CIP-113 core is
deployed alongside, and the certificate is a registered programmable token.

| Library component | Use in Gilt |
| --- | --- |
| Event-triggered-assets bond | Forked into the Gilt certificate, coupon and vault |
| Settings (`settings_typed`) | Protocol parameters (fees, windows, pause, attestor), changed by propose, delay, apply |
| Smart wallet | A borrower can be a multi-member wallet (`wallet_auth` adapter) |
| DAO | A borrower can be a DAO vote (`dao_treasury` adapter) |
| CIP-113 core | Registry and programmable-token rails for certificates |

## Run it

```bash
just build       # on-chain (blueprint), off-chain, midnight, frontend
just test        # unit tests of every component plus the devnet integration run
just frontend    # Vite dev server for the app
```

> [!NOTE]
> `just test` starts a local Yaci devnet for the end-to-end scenarios (about
> 7 minutes the first time, while the devnet components download).

**Frontend.** Copy [`frontend/.env.example`](frontend/.env.example) to
`frontend/.env`, keep `VITE_NETWORK=preprod`, and optionally set
`VITE_BLOCKFROST_PROJECT_ID`; without one it reads the chain through the public
Koios API (`VITE_KOIOS_URL`). The app loads `/deployment.json`, which
`just frontend` copies from `deploy/preprod.json`. Without a deployment it runs
on example data.

**Off-chain CLI.** `npx tsx src/cli.ts help` (from `off-chain/`) mirrors every
transaction. With no `INDEXER_URL` or `DEMETER_API_KEY` it uses the public Koios
API, so a preprod wallet mnemonic in `off-chain/.env` is all it needs.
`scripts/demo-preprod.ts` is the script that produced the deployment and the
demo loan below.

<details>
<summary><b>Screenshots</b></summary>
<br>

| Landing | Review | On schedule |
| :---: | :---: | :---: |
| <img src="pitch/img/F7-1440.png" alt="Landing page" width="280"> | <img src="pitch/img/F5-review-1440.png" alt="Review step" width="280"> | <img src="pitch/img/F6-onSchedule-1440.png" alt="Loan on schedule" width="280"> |

</details>

## Preprod deployment

Network: **preprod**. Source of truth: [`deploy/preprod.json`](deploy/preprod.json).

- **Manifest NFT:** [`69771f48…5b96#0`](https://preprod.cardanoscan.io/transaction/69771f486fc8db48cd5dd354fe93122e7162ebd51549d6f252e7c0c8841a5b96)
- **Settings:** [`cd8a01d2…4779#0`](https://preprod.cardanoscan.io/transaction/cd8a01d29d67b9eba78b7460d82263e2e7441a501241a7ddd69898c829fe4779)
- **Reference scripts** for every validator are published at the manifest hold
  address (listed under `refScripts` in the deployment file).

<details>
<summary><b>Script hashes, policy IDs and addresses</b></summary>
<br>

| Component | Script hash / policy ID | Address |
| --- | --- | --- |
| Auction | `58a406a274efd45db01c21a76fda2db111fa810c1ecb0875cd5165e2` | `addr_test1wpv2gp4zwnhaghdsrss6wm769kc3r75pps0vkzr4e4gktcsajtgn8` |
| Bid | `59c96ac0c71ae3e2854d2342c7ce2aab72b411a810823b3e02eba6ce` | `addr_test1wpvuj6kqcudw8c59f535937w924h9dq34qggywe7qt46dnsh50pnm` |
| Collateral | `9ca4e868f9fcdde3f3a2afcbcf760f26dd1ad5218ff5cffef3a49103` | `addr_test1wzw2f6rgl87dmcln52huhnmkpund6xk4yx8ltnl77wjfzqcena7wc` |
| Coupon vault | `dd11cb93b66d6ee94c2c5a6c3eeca0a664a4d46a88e45b1ee26b9eb4` | `addr_test1wrw3rjunkekka62v93dxc0hv5znxffx5d2ywgkc7uf4eadquu7gx9` |
| Manifest (hold script; NFT policy below) | `c7c9a883c39d60abcb032d4ade6acf2ea44c5b5c6090f5247f55931b` | `addr_test1wrrun2yrcwwkp27tqvk54hn2euh2gnzmt3sfpafy0a2exxct0kaxh` |
| Certificate (CIP-113 programmable policy) | `60904d13d354d8525cf5d527bc978c08943f2114175a8195f4d4d338` | n/a |
| Certificate issuance logic | `62d0bf6534cbde85aed96ecf0ad7f96b60e588a648f5a218b3ba3c23` | n/a |
| Certificate transfer logic | `ec5ebabe48a0dc2406b0fdd52b676d84b577e79690e7c9c263bc2444` | n/a |
| Certificate third-party logic | `d41bd78af02d9b8af5d4dc521989cfdac051d671c9ead685d4f69b1d` | n/a |
| Coupon policy | `2ae1ee5913b8fa4ab2fc9f5968f6fc50259d3dca2800ba2b2ec021ee` | n/a |
| Settings policy | `f7b5c606996ce6fc94444ec6e1fc9b5f2adf4896dc393af181e3b8d0` | `addr_test1wrmmt3sxn9kwdly5g38vdc0und0j4h6gjmwrjwh3s83m35q4tu8a9` |
| CIP-113 protocol params | n/a | `addr_test1wrdunmv9tu44l874jwtp7mxy8skwmcjppz2ds75k9jg0nlgp0hul4` |
| CIP-113 registry (origin node) | n/a | `addr_test1wpctesyddfxtu5ue3ek8n4um8n7ykpmx4hxzzy76zjpuswg336f7n` |
| CIP-113 issuance template | n/a | `addr_test1wrzl4fh7r03snj3alu4cu3kzmhj348ua0wh3hk3ue9nzxaqvw7r7t` |
| CIP-113 upgrade multisig config | n/a | `addr_test1wpxnjhzwjtfu9f57f75a86v6vrp7sa0df39mk76dha8vgecyghqa2` |

</details>

## Live demo loan on preprod

One loan was run end to end on preprod with minute-scale windows (4 min commit,
5 min reveal, 5 min funding window). The borrower is the deployer wallet, the
collateral is 1,000 units of a test token, and three separate lender wallets
placed six sealed bids.

<table>
<tr>
<td valign="top" width="55%">

| Term | Value |
| --- | --- |
| Display name | Gilt demo treasury |
| Loan id | `c5fe263d…a082` |
| Lot | 50 ADA, target 4 lots, minimum fill 2 |
| Maximum rate | 20.00% a year |
| Schedule | 2 payments, one every 3 minutes |

</td>
<td valign="top" width="45%">

| Lender | Bids (annual rate) |
| --- | --- |
| 1 | 5.00%, 6.00%, 7.00% |
| 2 | 8.00%, 8.00% |
| 3 | 15.00% |

</td>
</tr>
</table>

<sub>Full loan id: `c5fe263d5610eb382c655cda05f411f4d555827d569b68a1f679a082`</sub>

> [!TIP]
> **Result, read from the chain:** the auction **cleared at 8.00%** (800 bps)
> against the 20.00% cap, with **4 lots accepted**.

The three cheaper bids won outright and the two 8.00% bids tied at the margin,
so the earlier revealer won the last lot (`takeAtRate = 1`). All four winners
were funded at the single 8.00% rate (including lender 1's 5% to 7% bids), the
15.00% bid and the losing tie were refunded in full, and four certificates were
issued. At the protocol fee of 0.50% and a 50 ADA lot, each period's coupon at
8.00% is `lot * 800 * interval / (10000 * year)`, floored to lovelace.

<details>
<summary><b>Every transaction of the demo loan</b></summary>
<br>

| Step | Transaction |
| --- | --- |
| Mint demo collateral token (test policy) | [`de990916f957...`](https://preprod.cardanoscan.io/transaction/de990916f9570fa5222fc1841913705860e1b0f5a8f7209de25c6d40b3c7d2e5) |
| Create auction "Gilt demo treasury" | [`106b3fd3de03...`](https://preprod.cardanoscan.io/transaction/106b3fd3de038ff4326fde453f77c199457dd710a3974a832c0318fd97fbe1f5) |
| Commit: lender 1, three bids | [`cfae2a9a654a...`](https://preprod.cardanoscan.io/transaction/cfae2a9a654a9b9ab6e4714eab0d38e8e0aaaf3ce22de079a48b6e5a40746da1) |
| Commit: lender 2, two bids | [`94babb28a719...`](https://preprod.cardanoscan.io/transaction/94babb28a719a1828cb128c92c5f677988601650568a1e23224175712cee6ff7) |
| Commit: lender 3, one bid | [`4f5de119a13a...`](https://preprod.cardanoscan.io/transaction/4f5de119a13a0e287a328b83a2cde804380b39a25b845002f30e9afbcbff8154) |
| Reveal: lender 1 | [`1c223fbe7929...`](https://preprod.cardanoscan.io/transaction/1c223fbe7929cebc79028bef177869911cc441ea9d91ce041641be6e3987ea2b) |
| Reveal: lender 2 | [`f6ff9265e086...`](https://preprod.cardanoscan.io/transaction/f6ff9265e086d49eb5232bc0821e58a74c855e4e908b7840b3e2eddf5d0a7e0a) |
| Reveal: lender 3 | [`cb7b646ea45d...`](https://preprod.cardanoscan.io/transaction/cb7b646ea45dfcc38c9588ccc5c54274516b9b413695bffbf018364f2f13e784) |
| Close (clearing computed on chain) | [`5d0de7692335...`](https://preprod.cardanoscan.io/transaction/5d0de7692335412c79b7dbc327a064566769e35956485e0929b23b0aa06482ed) |
| Refund (losing bids) | [`b85b740b1e9b...`](https://preprod.cardanoscan.io/transaction/b85b740b1e9ba44cacfc4ac665b954d16237d462abdbe71830859fc3da258f3d), [`373c82ac52fe...`](https://preprod.cardanoscan.io/transaction/373c82ac52fe18631b1b9e0335630248479aecdb48c4fd18db9a700ac5cf6604) |
| Fund (winning bids, certificates issued) | [`b69735259795...`](https://preprod.cardanoscan.io/transaction/b6973525979589b700d8f023326756b991acf1f2f32259ec112d1b5d42c0ea80), [`9682f033c1aa...`](https://preprod.cardanoscan.io/transaction/9682f033c1aa1a91fd8daa7081a4271704b0cbaff6b0cdca54d5b7b5e7c61bd2) |

</details>

Repayment, coupon claims and graduation are covered by the devnet end-to-end
scenarios (`just test-integration`) rather than the preprod run, since the
preprod loan's schedule is intentionally minutes long.

## Security notes

The threat model, with each defence mapped to an invariant and a test, is in
[`spec/gilt.md`](spec/gilt.md) section 7. In short:

- 🔐 Bids are hash-committed with a 32-byte salt and a fixed size; reveal needs
  the owner's authorization; the clearing rate is recomputed on chain from the
  histogram; the marginal tie-break is fixed at reveal.
- 🏷️ Every payout of script-held value carries a `PayoutTag` datum naming the
  input it pays for, so one output cannot satisfy two inputs.
- 📸 Terms are snapshotted into the auction at creation; later Settings changes
  never alter a live loan. Pause blocks only new auctions and bids, never exits.
- 🚪 The default path is permissionless, and no admin or keeper key can move
  escrowed funds.
- ⚠️ Out of scope: lenders carry the price risk of the collateral token (there is
  no oracle), the CIP-113 core and the ContractsLibrary (v0.2.0, pre-release)
  are trusted infrastructure and are not audited, and reveals queue on the
  auction UTxO (a liveness limit, never a correctness one).

> [!WARNING]
> This is hackathon software and has not been audited. The preprod deployment
> uses throwaway test ADA.

## Midnight eligibility add-on (optional)

`midnight/` holds a Compact contract that lets a borrower prove privately on
Midnight that it is a KYB-approved treasury with enough reserves. A disclosed
attestor, named in the Gilt Settings, relays the proof to Cardano as an
eligibility token (`off-chain/src/gilt/attestor.ts`). When Settings set
`require_attestation`, CreateAuction needs that token; it is off in the preprod
deployment, so the add-on is not exercised on preprod. The attestor is trusted
for eligibility only: it gates auction creation and never touches funds. See
[`midnight/README.md`](midnight/README.md).

```bash
just build-midnight
just test-midnight
```

## More

- [`spec/gilt.md`](spec/gilt.md): protocol specification
- [`spec/devx-notes.md`](spec/devx-notes.md): tooling notes from building on cardano-init and the ContractsLibrary
- [`AGENTS.md`](AGENTS.md): component layout and conventions

---

<div align="center">
<sub>
Gilt builds on IOG's <a href="https://github.com/input-output-hk/contracts-library">contracts-library</a>
v0.2.0 and was scaffolded with <a href="https://github.com/input-output-hk/cardano-init">cardano-init</a>.
<br>
Built by Team Bright Shadow for the Cardano DevX Hackathon.
</sub>
</div>
