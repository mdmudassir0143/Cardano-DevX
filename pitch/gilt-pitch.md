# Gilt pitch deck (slide text)

## Slide 1

style="justify-content:center"> Cardano DevX Hackathon · Team Bright Shadow
Gilt
Sealed-bid rate auctions for loans to Cardano treasuries. One clearing rate. Bond certificates for lenders.
Mohammad Mudassir · live on preprod · built on IOG ContractsLibrary

## Slide 2

> 02
Problem
Treasuries that need runway have two bad options: dump the token or take a negotiated loan.
Cardano project and DAO treasuries are mostly native token and ADA, and funding is increasingly scarce: Input Output cut its 2026 treasury request to about $46.8M from $97.5M in 2025.
Selling tokens crushes the price. A borrower-set or pool-curve rate on a loan is arbitrary.
The measured gap
Largest Cardano lending markets on DefiLlama today:
Liqwid $2.82M TVL FluidTokens $2.03M TVL
Together about $4.9M , a tenth of one team's 2026 treasury ask.
Sources: CoinDesk, Input Output seeks $46.8M (coindesk.com/tech/2026/04/23/input-output-seeks-usd46-8-million-to-bring-bitcoin-defi-scaling-upgrade-to-cardano) · DefiLlama API, 12 Dec 2026: api.llama.fi/tvl/liqwid, api.llama.fi/tvl/fluidtokens (defillama.com/protocol/liqwid, defillama.com/protocol/fluidtokens)

## Slide 3

> 03
Customer
Treasuries with a token, a runway need and a governance process.
Project treasuries Teams funded by treasury withdrawals, such as Input Output, whose 2025 request passed (about 96M ADA) and who asked for $46.8M for 2026.
DAOs Borrow through a DAO vote ( dao_treasury adapter) or a multi-member wallet ( wallet_auth ), no custodian.
Intersect-style budgets The 2025 Intersect-administered cycle approved about 264M ADA of ecosystem funding: a market that already spends by vote.
Sources: coindesk.com/tech/2026/04/23/input-output-seeks-usd46-8-million-to-bring-bitcoin-defi-scaling-upgrade-to-cardano · bitcoinist.com/cardano-closes-264-million-ada-budget-cycle · Pilot customers not yet signed; these are the target segment.

## Slide 4

> 04
Why sealed bids
Honest rates without an operator: commit, reveal, clear at one price.
No curve, no negotiation. Lenders compete; the borrower gets the market rate.
Hash commitments. A bid is blake2b(loan, rate, salt, owner) ; equal-size bids leak nothing.
Uniform price. Everyone who wins is funded at the clearing rate, so bidding your true rate is safe.
Penalty for no-show reveals stops spam bidding.
Preprod demo
8.00%
6 sealed bids (5, 6, 7, 8, 8, 15%) from 3 lenders against a 20% cap. Lender 1 bid 5%, 6%, 7% and still pays and earns 8.00%.

## Slide 5

> 05
Product
Auctions, bidding with browser-held salts, review and portfolio.
Landing
Auction cleared at 8.00%
Borrow: review terms
Portfolio: loan on schedule

## Slide 6

> 06
How it works on-chain
Six steps, every rule enforced by validators.
1 CREATE Borrower locks collateral, publishes terms
2 COMMIT Lenders post hashed bids
3 REVEAL Rates opened into an on-chain histogram
4 CLOSE Clearing rate computed on chain
5 FUND Winners funded, CIP-113 certificates issued
6 SETTLE Coupons each period; default gives pro-rata collateral recovery
Forked from the IOG ContractsLibrary event-triggered-assets bond (certificate, coupon, vault).
Settings, smart wallet, DAO and CIP-113 components reused.
Anyone can close, fund, or trigger default: no operator decides rate, winners or default.
Optional Midnight proof of borrower eligibility.

## Slide 7

> 07
Business model
A protocol fee, fee_bps , on funded principal.
Set in on-chain Settings (changes need propose, delay, apply). Currently 0.50% (50 bps), taken when a lot is funded. No fee on failed auctions.
Illustrative only: assumes a 0.50% fee and the funded volumes shown, not a forecast.
Funded principal
Fee at 0.50%
$1M
$5,000
$5M
$25,000
$20M
$100,000
ILLUSTRATIVE. Fee = principal x fee_bps / 10,000.

## Slide 8

> 08
Competition
Pools set a curve. Gilt lets lenders price the loan.
Rate set by
Lender gets
Treasury-sized loans
Liqwid
Utilization curve
qTokens
Pool depth ($2.82M TVL)
FluidTokens
Peer terms / pools
Position NFTs
Order by order ($2.03M TVL)
Gilt
Sealed-bid auction
CIP-113 bond certificate with coupons
Purpose-built, collateral escrowed
Gilt complements pools: the same lenders can bid. Rate and product notes for Liqwid and FluidTokens are our summary, not sourced here.
TVL: DefiLlama API, 12 Dec 2026, api.llama.fi/tvl/liqwid and api.llama.fi/tvl/fluidtokens. Levvy reports no TVL on DefiLlama (0), so it is omitted.

## Slide 9

> 09
Traction
A full auction ran live on Cardano preprod.
8.00%
cleared rate, 6 sealed bids, 3 lenders, 4 lots funded
13
on-chain transactions: create, commit, reveal, close, refund, fund
452
on-chain checks · ~170 off-chain unit tests · 181 devnet end-to-end checks
Loan c5fe263d5610eb382c655cda05f411f4d555827d569b68a1f679a082 on preprod; transaction links in the repository README and deploy/preprod-demo.json. Repayment and default are covered by the devnet end-to-end scenarios.

## Slide 10

> 10
Roadmap
From preprod demo to mainnet.
NOW Preprod: full auction, bond certificates, frontend, keeper
NEXT Midnight: private borrower eligibility proof wired into create
THEN Audit and hardening; first pilot treasury
MAINNET Launch via the Cardano Foundation bounty path, with fee set by Settings

## Slide 11

style="justify-content:center"> Team
Bright Shadow
Mohammad Mudassir: protocol, validators, off-chain, frontend and this deck.
Gilt: let the market price the treasury loan.
