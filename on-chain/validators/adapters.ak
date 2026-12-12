//// Borrower adapters (spec/gilt.md §4.17). Both run under the withdraw-0
//// convention: a Gilt loan with `borrower = Script(adapter)` is authorized
//// only when the adapter's withdrawal is present and its rule holds.
//// Logic lives in `gilt/adapters`.

use cardano/address.{Credential, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/withdraw_zero.{accept_registration}
use gilt/adapters
use gilt/types.{GiltAction}

/// Smart-wallet borrower: approves iff a wallet UTxO of `wallet_policy` is
/// spent with the library `Spend` redeemer.
validator wallet_auth(wallet_policy: PolicyId) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    adapters.wallet_spent(self, wallet_policy)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

/// DAO borrower: approves the `GiltAction` redeemer iff a library DAO
/// proposal closes in this tx with the effect derived from that action as its
/// winner, the tx performs exactly that action on `gilt_auction_policy`
/// tokens, and (when set) the treasury smart wallet is spent with `Spend`.
validator dao_treasury(
  proposal_policy: PolicyId,
  treasury_wallet_policy: Option<PolicyId>,
  gilt_auction_policy: PolicyId,
) {
  withdraw(redeemer: GiltAction, account: Credential, self: Transaction) {
    expect Script(own) = account
    adapters.dao_approves(
      proposal_policy,
      treasury_wallet_policy,
      gilt_auction_policy,
      own,
      redeemer,
      self,
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
