//// Gilt's fork of the contracts-library event-triggered bond (Apache-2.0,
//// input-output-hk/contracts-library-aiken v0.2.0): the CIP-113 module
//// withdraw-0 validators. Certificates are minted by funding a winning bid
//// (`FundCert`) instead of a vault deposit. Logic lives in `gilt/bond/*`.

use cardano/address.{Credential}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/event_triggered/types.{
  ThirdPartyAction, ThirdPartyParams, TransferAction, TransferParams,
}
use contracts_library/withdraw_zero.{accept_registration}
use gilt/bond/issuance as issuance_logic
use gilt/bond/third_party as third_party_logic
use gilt/bond/transfer as transfer_logic
use gilt/types.{GiltMintingAction} as gilt_types

/// Issuance logic (withdraw-0): registration authority, `FundCert`, coupon
/// claim `Advance`, maturity `Retire` and default `RecoverCert`.
validator issuance(
  manifest_policy: PolicyId,
  registry_node_cs: PolicyId,
  issuer: Credential,
) {
  withdraw(redeemer: GiltMintingAction, account: Credential, self: Transaction) {
    issuance_logic.validate(
      redeemer,
      account,
      self,
      issuance_logic.MintingParams { manifest_policy, registry_node_cs, issuer },
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

/// Transfer logic (withdraw-0): name monotonicity; `start`, `cnt_policy` and
/// `loan_id` never change.
validator transfer(registry_node_cs: PolicyId) {
  withdraw(_redeemer: TransferAction, account: Credential, self: Transaction) {
    transfer_logic.validate(account, self, TransferParams { registry_node_cs })
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

/// Third-party logic (withdraw-0): the opt-in issuer trigger for a committed
/// certificate; the datum (including `loan_id`) is preserved.
validator third_party(registry_node_cs: PolicyId, issuer: Credential) {
  withdraw(_redeemer: ThirdPartyAction, account: Credential, self: Transaction) {
    third_party_logic.validate(
      account,
      self,
      ThirdPartyParams { registry_node_cs, issuer },
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
