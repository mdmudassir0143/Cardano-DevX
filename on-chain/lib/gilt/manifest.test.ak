use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey}
use cardano/transaction.{Input, Output, Transaction}
use gilt/fixtures.{
  collateral_input, loan_input, manifest, manifest_input, manifest_policy,
  mock_tx, params, settings_input, vault_input,
}
use gilt/manifest.{
  read_collateral, read_loan, read_manifest, read_settings, read_vault,
}
use gilt/types.{
  AuctionDatum, Bidding, CollateralDatum, GiltVaultDatum, Locked, Terms,
}

fn loan_id() -> ByteArray {
  bytearray.replicate(28, 7)
}

fn terms() -> Terms {
  Terms {
    borrower: VerificationKey(fixtures.key(1)),
    payout: fixtures.addr(1),
    lot: 100_000_000,
    target_lots: 4,
    min_fill_lots: 2,
    max_rate_bps: 2000,
    tick_bps: 25,
    interval_ms: 2_628_000_000,
    periods: 3,
    grace_ms: 86_400_000,
    funding_window_ms: 3_600_000,
    commit_deadline: 1000,
    reveal_deadline: 2000,
    collateral: (#"f0", "c", 10),
    attestation: None,
    fee_bps: 25,
    fee_address: fixtures.addr(200),
    penalty_bps: 1000,
    sweep_delay_ms: 604_800_000,
  }
}

test readers_find_state_by_nft() {
  let auction = AuctionDatum {
    loan_id: loan_id(),
    terms: terms(),
    phase: Bidding,
  }
  let vault = GiltVaultDatum { loan_id: loan_id(), paid: 5 }
  let coll = CollateralDatum { loan_id: loan_id(), phase: Locked { funded: 1 } }
  let tx = Transaction {
    ..mock_tx(),
    reference_inputs: [
      manifest_input(),
      settings_input(params()),
      loan_input(auction),
      collateral_input(coll),
    ],
    inputs: [vault_input(vault)],
  }
  and {
    read_manifest(tx, manifest_policy) == manifest(),
    read_settings(tx, manifest()) == params(),
    read_loan(tx, manifest(), loan_id()) == auction,
    read_vault(tx, manifest(), loan_id()) == vault,
    read_collateral(tx, manifest(), loan_id()) == coll,
  }
}

test read_loan_for_other_id_fails() fail {
  let auction = AuctionDatum {
    loan_id: loan_id(),
    terms: terms(),
    phase: Bidding,
  }
  let tx = Transaction {
    ..mock_tx(),
    reference_inputs: [manifest_input(), loan_input(auction)],
  }
  read_loan(tx, manifest(), bytearray.replicate(28, 8)) == auction
}

test read_vault_rejects_nft_at_wrong_address() fail {
  let vault = GiltVaultDatum { loan_id: loan_id(), paid: 5 }
  let good = vault_input(vault)
  let bad = Input {
    ..good,
    output: Output { ..good.output, address: addr_script(#"99") },
  }
  let tx = Transaction { ..mock_tx(), inputs: [bad] }
  read_vault(tx, manifest(), loan_id()) == vault
}

test read_collateral_rejects_nft_at_wrong_address() fail {
  let coll = CollateralDatum { loan_id: loan_id(), phase: Locked { funded: 1 } }
  let good = collateral_input(coll)
  let bad = Input {
    ..good,
    output: Output { ..good.output, address: addr_script(#"99") },
  }
  let tx = Transaction { ..mock_tx(), reference_inputs: [bad] }
  read_collateral(tx, manifest(), loan_id()) == coll
}

test read_loan_rejects_nft_at_wrong_address() fail {
  let auction = AuctionDatum {
    loan_id: loan_id(),
    terms: terms(),
    phase: Bidding,
  }
  let good = loan_input(auction)
  let bad = Input {
    ..good,
    output: Output { ..good.output, address: addr_script(#"99") },
  }
  let tx = Transaction { ..mock_tx(), reference_inputs: [bad] }
  read_loan(tx, manifest(), loan_id()) == auction
}

fn addr_script(h: ByteArray) -> Address {
  Address { payment_credential: Script(h), stake_credential: None }
}
