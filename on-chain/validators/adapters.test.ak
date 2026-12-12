// Tests for the borrower adapters `wallet_auth` and `dao_treasury`
// (spec/gilt.md §4.17).
//
// Every negative test is one change away from a passing positive fixture, so
// it fails only for the rule it names.

use adapters
use aiken/cbor
use aiken/collection/list
use aiken/crypto.{blake2b_224}
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{Assets, add, from_asset, from_lovelace, merge}
use cardano/certificate.{RegisterCredential, UnregisterCredential}
use cardano/transaction.{Input, NoDatum, Output, Spend, Transaction}
use contracts_library/dao/types.{EndProposal, TallyVotes} as dao
use contracts_library/smart_wallet/types as wallet
use gilt/adapters.{effect_hash} as logic
use gilt/fixtures.{addr, auction_hash, collateral_hash, outref}
use gilt/math.{auction_name, collateral_name, loan_id}
use gilt/types.{CancelAuction, GiltAction, Recover, Release}

const wallet_policy =
  #"5a000000000000000000000000000000000000000000000000000000"

const treasury_policy =
  #"5b000000000000000000000000000000000000000000000000000000"

const proposal_policy =
  #"9a000000000000000000000000000000000000000000000000000000"

const adapter_hash = #"ad000000000000000000000000000000000000000000000000000000"

const wallet_n = 10

const treasury_n = 11

const proposal_n = 20

const target_n = 30

// ---------------------------------------------------------------- fixtures

fn script_addr(h: ByteArray) -> Address {
  Address { payment_credential: Script(h), stake_credential: None }
}

fn input(n: Int, address: Address, value: Assets) -> Input {
  Input {
    output_reference: outref(n),
    output: Output {
      address,
      value: merge(from_lovelace(2_000_000), value),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn wallet_input(n: Int, policy: ByteArray) -> Input {
  input(n, script_addr(policy), from_asset(policy, "w", 1))
}

fn spend(n: Int, r: Data) -> Pair<transaction.ScriptPurpose, Data> {
  Pair(Spend(outref(n)), r)
}

fn wallet_tx(r: Data) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      input(1, addr(1), assets.zero),
      wallet_input(wallet_n, wallet_policy),
    ],
    redeemers: [spend(wallet_n, r)],
  }
}

fn wallet_ok(tx: Transaction) -> Bool {
  adapters.wallet_auth.withdraw(wallet_policy, Void, Script(adapter_hash), tx)
}

fn id() -> ByteArray {
  loan_id(outref(1))
}

fn other_id() -> ByteArray {
  loan_id(outref(2))
}

/// Approve spending loan `loan`'s UTxO holding NFT `name` with redeemer `r`.
fn act(loan: ByteArray, name: ByteArray, r: Data) -> GiltAction {
  GiltAction {
    loan_id: Some(loan),
    action: bytearray.concat(name, cbor.serialise(r)),
  }
}

fn cancel_action() -> GiltAction {
  act(id(), auction_name(id()), CancelAuction)
}

fn release_action() -> GiltAction {
  act(id(), collateral_name(id()), Release)
}

fn create_action() -> GiltAction {
  GiltAction { loan_id: None, action: cbor.serialise(outref(1)) }
}

fn proposal_input() -> Input {
  input(
    proposal_n,
    script_addr(proposal_policy),
    from_asset(proposal_policy, "p", 1),
  )
}

/// `EndProposal` declaring `winner`.
fn end(winner: Option<ByteArray>) -> Data {
  let r: Data = EndProposal { winner }
  r
}

fn winner_for(a: GiltAction) -> Data {
  end(Some(effect_hash(adapter_hash, a)))
}

/// The loan's Collateral UTxO (collateral NFT `63 ++ id`).
fn collateral_input(loan: ByteArray) -> Input {
  input(
    target_n,
    script_addr(collateral_hash),
    from_asset(auction_hash, collateral_name(loan), 1) |> add(#"f0", "c", 10),
  )
}

/// A release of loan `id` closing the proposal with `proposal_r`.
fn release_tx(proposal_r: Data) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [proposal_input(), collateral_input(id())],
    redeemers: [spend(proposal_n, proposal_r), spend(target_n, Release)],
    mint: from_asset(proposal_policy, "p", -1),
  }
}

/// A create of loan `loan_id(outref(1))` closing the proposal.
fn create_tx(proposal_r: Data) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [input(1, addr(1), assets.zero), proposal_input()],
    redeemers: [spend(proposal_n, proposal_r)],
    mint: from_asset(proposal_policy, "p", -1)
      |> add(auction_hash, auction_name(id()), 1),
  }
}

fn dao(wallet: Option<ByteArray>, a: GiltAction, tx: Transaction) -> Bool {
  adapters.dao_treasury.withdraw(
    proposal_policy,
    wallet,
    auction_hash,
    a,
    Script(adapter_hash),
    tx,
  )
}

// ------------------------------------------------------------- wallet_auth

test wallet_auth_ok_with_wallet_spend() {
  wallet_ok(wallet_tx(wallet.Spend))
}

test wallet_auth_fails_without_wallet_input() fail {
  let tx = wallet_tx(wallet.Spend)
  wallet_ok(
    Transaction {
      ..tx,
      inputs: list.filter(
        tx.inputs,
        fn(i) { i.output_reference != outref(wallet_n) },
      ),
    },
  )
}

test wallet_auth_fails_wallet_deposit_redeemer() fail {
  wallet_ok(wallet_tx(wallet.Deposit { out_ix: 0 }))
}

test wallet_auth_fails_wallet_update_redeemer() fail {
  wallet_ok(wallet_tx(wallet.UpdatePermissions { out_ix: 0 }))
}

test wallet_auth_fails_other_wallet_policy() fail {
  wallet_ok(
    Transaction {
      ..wallet_tx(wallet.Spend),
      inputs: [
        input(1, addr(1), assets.zero),
        // At the wallet address, but holding another policy's NFT.
        input(
          wallet_n,
          script_addr(wallet_policy),
          from_asset(treasury_policy, "w", 1),
        ),
      ],
    },
  )
}

test wallet_auth_fails_nft_off_wallet_address() fail {
  wallet_ok(
    Transaction {
      ..wallet_tx(wallet.Spend),
      inputs: [
        input(1, addr(1), assets.zero),
        input(wallet_n, addr(2), from_asset(wallet_policy, "w", 1)),
      ],
    },
  )
}

test wallet_auth_fails_wallet_spent_without_redeemer() fail {
  let tx = wallet_tx(wallet.Spend)
  wallet_ok(Transaction { ..tx, redeemers: [] })
}

test wallet_auth_fails_wallet_in_reference_inputs() fail {
  // The wallet UTxO is only referenced; its `Spend` redeemer pair is kept,
  // so the missing spend is the sole difference from the positive fixture.
  let tx = wallet_tx(wallet.Spend)
  wallet_ok(
    Transaction {
      ..tx,
      inputs: [input(1, addr(1), assets.zero)],
      reference_inputs: [wallet_input(wallet_n, wallet_policy)],
    },
  )
}

// ------------------------------------------------------------ dao_treasury

test dao_ok_winning_proposal_names_loan() {
  dao(None, release_action(), release_tx(winner_for(release_action())))
}

test dao_ok_cancel() {
  let a = cancel_action()
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      proposal_input(),
      input(
        target_n,
        script_addr(auction_hash),
        from_asset(auction_hash, auction_name(id()), 1),
      ),
    ],
    redeemers: [
      spend(proposal_n, winner_for(a)),
      spend(target_n, CancelAuction),
    ],
  }
  dao(None, a, tx)
}

test dao_ok_create() {
  dao(None, create_action(), create_tx(winner_for(create_action())))
}

test dao_fails_losing_proposal() fail {
  // The poll closed with another option's effect as the winner.
  dao(None, release_action(), release_tx(end(Some(adapter_hash))))
}

test dao_fails_no_winner() fail {
  dao(None, release_action(), release_tx(end(None)))
}

test dao_fails_proposal_not_closed() fail {
  dao(None, release_action(), release_tx(TallyVotes))
}

test dao_fails_other_loan() fail {
  // The winning proposal approved releasing another loan.
  dao(
    None,
    release_action(),
    release_tx(
      winner_for(act(other_id(), collateral_name(other_id()), Release)),
    ),
  )
}

test dao_fails_other_action_bytes() fail {
  // The proposal approved cancelling loan `id`; the tx releases it instead.
  let a = cancel_action()
  dao(None, a, release_tx(winner_for(a)))
}

test dao_fails_collateral_other_redeemer() fail {
  // Release was approved; the collateral is spent with `Recover` instead.
  let tx = release_tx(winner_for(release_action()))
  dao(
    None,
    release_action(),
    Transaction {
      ..tx,
      redeemers: [
        spend(proposal_n, winner_for(release_action())),
        spend(target_n, Recover),
      ],
    },
  )
}

test dao_fails_target_not_in_tx() fail {
  // Proposal and redeemer agree on another loan, but the tx acts on `id`.
  let a = act(other_id(), collateral_name(other_id()), Release)
  let tx = release_tx(winner_for(a))
  dao(
    None,
    a,
    Transaction {
      ..tx,
      inputs: [proposal_input(), input(target_n, addr(3), assets.zero)],
    },
  )
}

test dao_fails_proposal_referenced_not_spent() fail {
  // One-shot: a referenced proposal is not closed by this tx.
  let tx = release_tx(winner_for(release_action()))
  dao(
    None,
    release_action(),
    Transaction {
      ..tx,
      inputs: [collateral_input(id())],
      reference_inputs: [proposal_input()],
      redeemers: [spend(target_n, Release)],
    },
  )
}

test dao_fails_proposal_off_proposal_address() fail {
  let tx = release_tx(winner_for(release_action()))
  dao(
    None,
    release_action(),
    Transaction {
      ..tx,
      inputs: [
        input(proposal_n, addr(4), from_asset(proposal_policy, "p", 1)),
        collateral_input(id()),
      ],
    },
  )
}

test dao_fails_second_loan_input() fail {
  // A second loan's UTxO rides on the same authorization.
  let tx = release_tx(winner_for(release_action()))
  dao(
    None,
    release_action(),
    Transaction {
      ..tx,
      inputs: list.concat(
        tx.inputs,
        [
          input(
            40,
            script_addr(auction_hash),
            from_asset(auction_hash, auction_name(other_id()), 1),
          ),
        ],
      ),
    },
  )
}

test dao_fails_second_loan_mint() fail {
  // A create of another loan rides on the same authorization.
  let tx = release_tx(winner_for(release_action()))
  dao(
    None,
    release_action(),
    Transaction {
      ..tx,
      mint: tx.mint |> add(auction_hash, auction_name(other_id()), 1),
    },
  )
}

test dao_create_fails_seed_not_spent() fail {
  let tx = create_tx(winner_for(create_action()))
  dao(None, create_action(), Transaction { ..tx, inputs: [proposal_input()] })
}

test dao_create_fails_other_loan_minted() fail {
  // The approved seed is spent, but the minted auction NFT is another loan's.
  let tx = create_tx(winner_for(create_action()))
  dao(
    None,
    create_action(),
    Transaction {
      ..tx,
      mint: from_asset(proposal_policy, "p", -1)
        |> add(auction_hash, auction_name(other_id()), 1),
    },
  )
}

test dao_create_fails_with_loan_input() fail {
  let tx = create_tx(winner_for(create_action()))
  dao(
    None,
    create_action(),
    Transaction {
      ..tx,
      inputs: list.concat(tx.inputs, [collateral_input(other_id())]),
    },
  )
}

test dao_ok_with_treasury_wallet() {
  let tx = release_tx(winner_for(release_action()))
  dao(
    Some(treasury_policy),
    release_action(),
    Transaction {
      ..tx,
      inputs: list.concat(
        tx.inputs,
        [wallet_input(treasury_n, treasury_policy)],
      ),
      redeemers: list.concat(tx.redeemers, [spend(treasury_n, wallet.Spend)]),
    },
  )
}

test dao_fails_treasury_wallet_missing() fail {
  dao(
    Some(treasury_policy),
    release_action(),
    release_tx(winner_for(release_action())),
  )
}

// ------------------------------------------------------------ effect hash

/// Full golden path `GiltAction -> cbor -> tag -> effect hash` for adapter
/// `ad00..00` (27 zero bytes after `ad`). `tag = blake2b_224(own ++ cbor)`;
/// effect = native script `8202828201808200581c ++ tag`, hashed with
/// `@cardano-sdk/core` `NativeScript.fromCbor(..).hash()` off-chain to the
/// same values. Off-chain code tests against these vectors.
fn golden(
  a: GiltAction,
  cbor_hex: ByteArray,
  tag_hex: ByteArray,
  effect_hex: ByteArray,
) -> Bool {
  let bytes = cbor.serialise(a)
  let tag = blake2b_224(bytearray.concat(adapter_hash, bytes))
  trace @"cbor": bytes
  trace @"tag": tag
  trace @"effect": effect_hash(adapter_hash, a)
  and {
    bytes == cbor_hex,
    tag == tag_hex,
    effect_hash(adapter_hash, a) == effect_hex,
  }
}

/// Release of loan `id = loan_id(outref(1))` =
/// `0a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636`:
/// `GiltAction { Some(id), 63 ++ id ++ cbor(Release) }`.
test effect_golden_release() {
  golden(
    release_action(),
    #"d8799fd8799f581c0a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636ff5820630a423bb14bbcc3088c13c33676679de890ec9f90855d5055b77bc636d87a80ff",
    #"834961c3da2bf7fc32581df6b7a1434a5b02c52eb8f65a21d7474972",
    #"96ef2ff84a87e6ede6c6ae5cf99d5af72f58a8d0a6f49beef4db6577",
  )
}

/// Create from seed `outref(1)` (tx id 32 zero bytes, index 1):
/// `GiltAction { None, cbor(seed) }`.
test effect_golden_create() {
  golden(
    create_action(),
    #"d8799fd87a805827d8799f5820000000000000000000000000000000000000000000000000000000000000000001ffff",
    #"f75b35c26bbc04f9579a775bd380428a614bb75653ac61f8bf15e664",
    #"538a7c8ceef9b12a6b6cb0e7889ae4b1759a759f72b73230c7601f03",
  )
}

// ----------------------------------------------------------------- publish

test publish_accepts_registration_only() {
  let tx = transaction.placeholder
  let reg = RegisterCredential {
    credential: Script(adapter_hash),
    deposit: Never,
  }
  let unreg = UnregisterCredential {
    credential: Script(adapter_hash),
    refund: Never,
  }
  and {
    adapters.wallet_auth.publish(wallet_policy, Void, reg, tx),
    !adapters.wallet_auth.publish(wallet_policy, Void, unreg, tx),
    adapters.dao_treasury.publish(
      proposal_policy,
      None,
      auction_hash,
      Void,
      reg,
      tx,
    ),
    !adapters.dao_treasury.publish(
      proposal_policy,
      None,
      auction_hash,
      Void,
      unreg,
      tx,
    ),
  }
}
