//// Shared on-chain types for Gilt. Field order is part of the wire format:
//// off-chain code encodes these as Plutus Data constructors in this order.

use cardano/address.{Address, Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use contracts_library/event_triggered/types.{Payout}

/// Protocol parameters stored in the Settings datum.
pub type GiltParams {
  fee_bps: Int,
  fee_address: Address,
  penalty_bps: Int,
  tick_bps: Int,
  max_ticks: Int,
  min_commit_ms: Int,
  min_reveal_ms: Int,
  min_funding_ms: Int,
  min_grace_ms: Int,
  sweep_delay_ms: Int,
  paused: Bool,
  attestor: Option<Credential>,
  require_attestation: Bool,
}

/// `current` field of the library Settings datum; `Constr(0, [_])` as required
/// by the library's `settings_typed` validator.
pub type ProtocolSettings {
  gilt: GiltParams,
}

/// Immutable reference UTxO datum holding every script hash and policy.
pub type GiltManifest {
  auction: ScriptHash,
  bid: ScriptHash,
  issuance: ScriptHash,
  cip_policy: PolicyId,
  transfer: ScriptHash,
  third_party: ScriptHash,
  coupon_policy: PolicyId,
  vault: ScriptHash,
  collateral: ScriptHash,
  registry_node_cs: PolicyId,
  plb: ScriptHash,
  settings_policy: PolicyId,
  settings_name: AssetName,
}

pub type ScriptHash =
  ByteArray

pub type Terms {
  borrower: Credential,
  payout: Address,
  lot: Int,
  target_lots: Int,
  min_fill_lots: Int,
  max_rate_bps: Int,
  tick_bps: Int,
  interval_ms: Int,
  periods: Int,
  grace_ms: Int,
  funding_window_ms: Int,
  commit_deadline: Int,
  reveal_deadline: Int,
  collateral: (PolicyId, AssetName, Int),
  attestation: Option<(PolicyId, AssetName)>,
  fee_bps: Int,
  fee_address: Address,
  penalty_bps: Int,
  sweep_delay_ms: Int,
}

pub type Phase {
  Bidding
  /// rate_bps -> lots, ascending by rate.
  Revealing { histogram: Pairs<Int, Int> }
  Cancelled
  Failed
  Settled {
    rate_bps: Int,
    accepted: Int,
    take_at_rate: Int,
    coupon: Int,
    loan_start: Int,
  }
}

pub type AuctionDatum {
  loan_id: ByteArray,
  terms: Terms,
  phase: Phase,
}

pub type AuctionAction {
  CreateAuction { seed: OutputReference }
  CancelAuction
  RecordReveal
  Close
}

pub type CommitPreimage {
  loan_id: ByteArray,
  rate_bps: Int,
  salt: ByteArray,
  owner: Credential,
}

pub type BidState {
  Sealed { commitment: ByteArray }
  Revealed { rate_bps: Int, seq: Int }
}

pub type BidDatum {
  loan_id: ByteArray,
  owner: Credential,
  refund: Address,
  state: BidState,
}

pub type BidAction {
  Reveal { rate_bps: Int, salt: ByteArray }
  Fund
  Refund
  SettleUnrevealed
}

pub type BidMint {
  MintBid
  BurnBid
}

pub type CollateralPhase {
  Locked { funded: Int }
  Defaulted { live: Int, defaulted_at: Int }
  Released
}

pub type CollateralDatum {
  loan_id: ByteArray,
  phase: CollateralPhase,
}

pub type CollateralAction {
  CountFunding
  Release
  TriggerDefault
  Recover
}

pub type GiltVaultDatum {
  loan_id: ByteArray,
  paid: Int,
}

pub type GiltVaultAction {
  Repay
  Redeem { payouts: List<Payout> }
  SweepLeftover
}

pub type GiltCertificateDatum {
  start: Int,
  commit: Option<Credential>,
  cnt_policy: PolicyId,
  loan_id: ByteArray,
}

pub type GiltMintingAction {
  Register
  FundCert
  Advance
  Retire
  RecoverCert
}

/// Inline datum of every payout output released from script-held funds; names
/// the input it pays for (double-satisfaction guard).
pub type PayoutTag {
  source: OutputReference,
}

/// The Gilt action a DAO proposal approves (`dao_treasury` withdraw
/// redeemer). `loan_id: Some(id)` with `action = nft_name ++ cbor(redeemer)`
/// for the loan's spent Auction (`61 ++ id`, cancel) or Collateral
/// (`63 ++ id`, release) input; `loan_id: None` with
/// `action = cbor(seed)` for a create (spec/gilt.md §4.17).
pub type GiltAction {
  loan_id: Option<ByteArray>,
  action: ByteArray,
}
