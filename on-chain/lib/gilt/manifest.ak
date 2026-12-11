//// Readers for the shared reference state: manifest, settings and per-loan
//// UTxOs. Every reader locates its UTxO by exact NFT (policy and name).

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId, quantity_of, tokens}
use cardano/transaction.{InlineDatum, Input, Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use gilt/math.{auction_name, collateral_name, vault_name}
use gilt/types.{
  AuctionDatum, CollateralDatum, GiltManifest, GiltParams, GiltVaultDatum,
  ProtocolSettings,
}

/// The manifest UTxO: the reference input carrying the one-shot manifest NFT
/// (any asset name under `manifest_policy`).
pub fn read_manifest(tx: Transaction, manifest_policy: PolicyId) -> GiltManifest {
  let Transaction { reference_inputs, .. } = tx
  let manifest_input = list.expect_find(
    reference_inputs,
    fn(i) { !dict.is_empty(tokens(i.output.value, manifest_policy)) },
  )
  expect InlineDatum(datum) = manifest_input.output.datum
  expect manifest: GiltManifest = datum
  manifest
}

/// Protocol parameters from the Settings reference input named by the manifest.
pub fn read_settings(tx: Transaction, m: GiltManifest) -> GiltParams {
  let settings = get_settings_datum(tx, m.settings_policy, m.settings_name)
  expect ProtocolSettings { gilt } = settings.current
  gilt
}

/// The input holding exactly one `(policy, name)` NFT **and** sitting at the
/// script `home`; an NFT parked at any other address is not state.
fn find_nft(
  inputs: List<Input>,
  policy: PolicyId,
  name: AssetName,
  home: ByteArray,
) -> Input {
  list.expect_find(
    inputs,
    fn(i) {
      quantity_of(i.output.value, policy, name) == 1 && i.output.address.payment_credential == Script(
        home,
      )
    },
  )
}

fn datum_of(input: Input) -> Data {
  expect InlineDatum(datum) = input.output.datum
  datum
}

/// The Auction / loan-state UTxO, read as a reference input.
pub fn read_loan(
  tx: Transaction,
  m: GiltManifest,
  loan_id: ByteArray,
) -> AuctionDatum {
  let input = find_nft(
    tx.reference_inputs,
    m.auction,
    auction_name(loan_id),
    m.auction,
  )
  expect datum: AuctionDatum = datum_of(input)
  datum
}

/// The vault UTxO, as a reference input or a spent input.
pub fn read_vault(
  tx: Transaction,
  m: GiltManifest,
  loan_id: ByteArray,
) -> GiltVaultDatum {
  let input = find_nft(
    list.concat(tx.reference_inputs, tx.inputs),
    m.auction,
    vault_name(loan_id),
    m.vault,
  )
  expect datum: GiltVaultDatum = datum_of(input)
  datum
}

/// The collateral-state UTxO, as a reference input or a spent input.
pub fn read_collateral(
  tx: Transaction,
  m: GiltManifest,
  loan_id: ByteArray,
) -> CollateralDatum {
  let input = find_nft(
    list.concat(tx.reference_inputs, tx.inputs),
    m.auction,
    collateral_name(loan_id),
    m.collateral,
  )
  expect datum: CollateralDatum = datum_of(input)
  datum
}
