//// Manifest NFT policy (one-shot) and the always-fail home of the manifest
//// UTxO. The manifest is never spent.

use aiken/collection/dict
use aiken/collection/list
use cardano/assets.{PolicyId, tokens}
use cardano/transaction.{OutputReference, Transaction}

validator manifest_nft(seed: OutputReference) {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    let spends_seed = list.any(
      self.inputs,
      fn(i) { i.output_reference == seed },
    )
    let minted = dict.to_pairs(tokens(self.mint, policy_id))
    spends_seed && when minted is {
      [Pair(_, 1)] -> True
      _ -> False
    }
  }

  else(_) {
    fail
  }
}

validator hold {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    _own_ref: OutputReference,
    _self: Transaction,
  ) {
    False
  }

  else(_) {
    fail
  }
}
