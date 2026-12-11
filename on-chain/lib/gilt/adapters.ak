//// Borrower adapters (spec/gilt.md §4.17): withdraw-0 scripts that let a
//// library smart wallet or a library DAO act as a Gilt borrower credential.
//// Gilt validators only check `is_authorized(Script(adapter), ..)`, i.e. that
//// the adapter's withdrawal is present; these rules decide what it approves.

use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{ScriptHash, blake2b_224}
use aiken/primitive/bytearray
use cardano/address.{Script}
use cardano/assets.{PolicyId, has_any_nft, quantity_of, tokens}
use cardano/transaction.{Input, OutputReference, Spend, Transaction}
use contracts_library/dao/proposal/effect.{am_i_the_winner}
use contracts_library/smart_wallet/types as wallet
use gilt/math.{auction_name, collateral_name, vault_name}
use gilt/types.{GiltAction}

fn redeemer_of(self: Transaction, ref: OutputReference) -> Option<Data> {
  pairs.get_first(self.redeemers, Spend(ref))
}

// ------------------------------------------------------------- wallet_auth

/// A wallet UTxO of `wallet_policy` (any NFT under it, at the wallet script's
/// own address) is spent with the library smart-wallet `Spend` redeemer, so
/// the wallet's M-of-N floor and its delegated spenders run in this tx.
pub fn wallet_spent(self: Transaction, wallet_policy: PolicyId) -> Bool {
  let spend: Data = wallet.Spend
  list.any(
    self.inputs,
    fn(i: Input) {
      and {
        has_any_nft(i.output.value, wallet_policy),
        i.output.address.payment_credential == Script(wallet_policy),
        redeemer_of(self, i.output_reference) == Some(spend),
      }
    },
  )
}

// ------------------------------------------------------------ dao_treasury

/// CBOR prefix of the native script `RequireAnyOf [RequireAllOf [],
/// RequireSignature tag]` up to its 28-byte `tag`:
/// `[2, [[1, []], [0, h'<tag>']]]`. The script always validates; `tag` only
/// makes its hash unique to one approved action.
const effect_script_prefix = #"8202828201808200581c"

/// The effect script hash a DAO proposal lists (in `results`) to approve
/// `action` for the adapter `own`: the hash of the native script above with
/// `tag = blake2b_224(own ++ cbor(action))`, i.e.
/// `blake2b_224(0x00 ++ prefix ++ tag)` (native-script hash, language tag 0).
pub fn effect_hash(own: ScriptHash, action: GiltAction) -> ScriptHash {
  let tag = blake2b_224(bytearray.concat(own, cbor.serialise(action)))
  blake2b_224(
    bytearray.concat(#"00", bytearray.concat(effect_script_prefix, tag)),
  )
}

/// The transaction performs exactly the approved Gilt action and touches no
/// other loan under `gilt_policy` (the auction policy):
///
/// - `Some(id)`: every input carrying a `gilt_policy` token and every
///   `gilt_policy` mint/burn concerns loan `id` only; some spent input holds
///   the loan's target NFT `name`, the auction NFT (`61 ++ id`, cancel) or the
///   collateral NFT (`63 ++ id`, release), and `action = name ++ cbor(r)`
///   for its spend redeemer `r`. The name prefix keeps actions of the two
///   UTxOs apart: `CancelAuction` and `Release` share the same `Data`.
/// - `None` (create): `action = cbor(seed)`; that seed is spent, no input
///   carries a `gilt_policy` token, and the `gilt_policy` mint is exactly one
///   `61 ++ blake2b_224(action)` (= `auction_name(loan_id(seed))`).
pub fn action_matches(
  gilt_policy: PolicyId,
  a: GiltAction,
  self: Transaction,
) -> Bool {
  let gilt_inputs = list.filter(
    self.inputs,
    fn(i: Input) { !dict.is_empty(tokens(i.output.value, gilt_policy)) },
  )
  when a.loan_id is {
    Some(id) -> {
      let names = [auction_name(id), vault_name(id), collateral_name(id)]
      let own_loan = fn(n) { list.has(names, n) }
      and {
        list.all(
          gilt_inputs,
          fn(i) {
            list.all(dict.keys(tokens(i.output.value, gilt_policy)), own_loan)
          },
        ),
        list.all(dict.keys(tokens(self.mint, gilt_policy)), own_loan),
        list.any(
          gilt_inputs,
          fn(i) {
            let target = fn(name) {
              and {
                quantity_of(i.output.value, gilt_policy, name) == 1,
                when redeemer_of(self, i.output_reference) is {
                  Some(r) ->
                    bytearray.concat(name, cbor.serialise(r)) == a.action
                  None -> False
                },
              }
            }
            target(auction_name(id)) || target(collateral_name(id))
          },
        ),
      }
    }
    None -> and {
        list.any(
          self.inputs,
          fn(i) { cbor.serialise(i.output_reference) == a.action },
        ),
        gilt_inputs == [],
        dict.to_pairs(tokens(self.mint, gilt_policy)) == [
          Pair(auction_name(blake2b_224(a.action)), 1),
        ],
      }
  }
}

/// `dao_treasury` withdraw rule: exactly one library DAO proposal (pinned by
/// `proposal_policy`) is closed in this transaction with `EndProposal` naming
/// the effect derived from `a` as the winner (library `am_i_the_winner`); the
/// transaction performs exactly `a`; and, when `treasury_wallet_policy` is
/// set, the DAO's treasury smart wallet is spent with `Spend`.
pub fn dao_approves(
  proposal_policy: PolicyId,
  treasury_wallet_policy: Option<PolicyId>,
  gilt_policy: PolicyId,
  own: ScriptHash,
  a: GiltAction,
  self: Transaction,
) -> Bool {
  and {
    am_i_the_winner(proposal_policy, effect_hash(own, a), self),
    action_matches(gilt_policy, a, self),
    when treasury_wallet_policy is {
      Some(p) -> wallet_spent(self, p)
      None -> True
    },
  }
}
