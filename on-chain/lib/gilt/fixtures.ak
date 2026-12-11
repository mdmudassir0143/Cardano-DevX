//// Test fixtures: a consistent manifest, settings and loan-state UTxOs.

use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/types as settings_types
use gilt/math.{auction_name, collateral_name, vault_name}
use gilt/types.{
  AuctionDatum, BidDatum, CollateralDatum, GiltManifest, GiltParams,
  GiltVaultDatum, ProtocolSettings,
}

pub const manifest_policy =
  #"aa000000000000000000000000000000000000000000000000000000"

pub const manifest_token = "manifest"

pub const settings_policy =
  #"bb000000000000000000000000000000000000000000000000000000"

pub const settings_token = "settings"

pub const auction_hash =
  #"a1000000000000000000000000000000000000000000000000000000"

pub const bid_hash = #"b1000000000000000000000000000000000000000000000000000000"

pub const vault_hash =
  #"c1000000000000000000000000000000000000000000000000000000"

pub const collateral_hash =
  #"d1000000000000000000000000000000000000000000000000000000"

/// 28-byte key hash: 27 zero bytes then `n` (0..255).
pub fn key(n: Int) -> ByteArray {
  bytearray.push(bytearray.replicate(27, 0), n)
}

pub fn outref(n: Int) -> OutputReference {
  OutputReference {
    transaction_id: bytearray.replicate(32, 0),
    output_index: n,
  }
}

pub fn addr(n: Int) -> Address {
  Address {
    payment_credential: VerificationKey(key(n)),
    stake_credential: None,
  }
}

pub fn owner(n: Int) -> Credential {
  VerificationKey(key(n))
}

pub fn manifest() -> GiltManifest {
  GiltManifest {
    auction: auction_hash,
    bid: bid_hash,
    issuance: #"e1000000000000000000000000000000000000000000000000000000",
    cip_policy: #"e2000000000000000000000000000000000000000000000000000000",
    transfer: #"e3000000000000000000000000000000000000000000000000000000",
    third_party: #"e4000000000000000000000000000000000000000000000000000000",
    coupon_policy: #"e5000000000000000000000000000000000000000000000000000000",
    vault: vault_hash,
    collateral: collateral_hash,
    registry_node_cs: #"e6000000000000000000000000000000000000000000000000000000",
    plb: #"e7000000000000000000000000000000000000000000000000000000",
    settings_policy,
    settings_name: settings_token,
  }
}

pub fn params() -> GiltParams {
  GiltParams {
    fee_bps: 25,
    fee_address: addr(200),
    penalty_bps: 1000,
    tick_bps: 25,
    max_ticks: 400,
    min_commit_ms: 3_600_000,
    min_reveal_ms: 3_600_000,
    min_funding_ms: 3_600_000,
    min_grace_ms: 86_400_000,
    sweep_delay_ms: 604_800_000,
    paused: False,
    attestor: None,
    require_attestation: False,
  }
}

pub fn mock_tx() -> Transaction {
  placeholder
}

/// Manifest UTxO at an always-fail script, carrying the manifest NFT.
pub fn manifest_input() -> Input {
  Input {
    output_reference: outref(100),
    output: Output {
      address: Address {
        payment_credential: Script(#"00"),
        stake_credential: None,
      },
      value: from_lovelace(2_000_000)
        |> add(manifest_policy, manifest_token, 1),
      datum: InlineDatum(manifest()),
      reference_script: None,
    },
  }
}

pub fn settings_input(p: GiltParams) -> Input {
  let current: Data = ProtocolSettings { gilt: p }
  Input {
    output_reference: outref(101),
    output: Output {
      address: Address {
        payment_credential: Script(settings_policy),
        stake_credential: None,
      },
      value: from_lovelace(2_000_000) |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(
        settings_types.SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

fn nft_input(
  n: Int,
  hash: ByteArray,
  name: ByteArray,
  datum: Data,
  lovelace: Int,
) -> Input {
  Input {
    output_reference: outref(n),
    output: Output {
      address: Address {
        payment_credential: Script(hash),
        stake_credential: None,
      },
      value: from_lovelace(lovelace) |> add(auction_hash, name, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

pub fn loan_input(datum: AuctionDatum) -> Input {
  nft_input(102, auction_hash, auction_name(datum.loan_id), datum, 2_000_000)
}

pub fn vault_input(datum: GiltVaultDatum) -> Input {
  nft_input(103, vault_hash, vault_name(datum.loan_id), datum, 2_000_000)
}

pub fn collateral_input(datum: CollateralDatum) -> Input {
  nft_input(
    104,
    collateral_hash,
    collateral_name(datum.loan_id),
    datum,
    2_000_000,
  )
}

/// A bid UTxO holding the bid token (policy = bid script, name = loan_id) and
/// `lot` lovelace.
pub fn bid_input(datum: BidDatum, lot: Int) -> Input {
  Input {
    output_reference: outref(105),
    output: Output {
      address: Address {
        payment_credential: Script(bid_hash),
        stake_credential: None,
      },
      value: from_asset(bid_hash, datum.loan_id, 1) |> add("", "", lot),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

pub fn plain_output(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}
