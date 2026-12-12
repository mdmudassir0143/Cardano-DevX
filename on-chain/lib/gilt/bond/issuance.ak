//// Minting logic (withdraw-0) for the event-triggered assets substandard —
//// the tokenized bond's issuance and registry-lifecycle authority (spec §4.1,
//// §4.2, §4.5, §4.7).
////
//// The minting credential is frozen at registration and is also the
//// registration authority, so this validator runs in four contexts and
//// cross-checks the claimed mode against the transaction shape. The governed
//// policy id is a hash *of* this script's applied form, so it is never baked:
//// every mode resolves it at runtime from the registry node.
////
//// The module is schedule-agnostic: the certificate's `cnt_policy` selects the
//// coupon terms, and the coupon policy validates time/amount/transition. These
//// modes validate the certificate's own state machine and require the
//// corresponding coupon mint, so no advance or retirement can skip its coupon.
////
//// gilt: `Deposit` is replaced by `FundCert` (a certificate per funded winning
//// bid, no vault), `RecoverCert` is added (burn against a collateral
//// recovery), and the frozen stance and coupon policy come from the
//// GiltManifest (spec/gilt.md §3.7, §4.7, §4.11, §4.15).

// Forked for Gilt from input-output-hk/contracts-library-aiken v0.2.0,
// lib/contracts_library/event_triggered/issuance.ak.
// Copyright 2026 Input Output (Hong Kong) Ltd. Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0). Every change from upstream is
// marked with a `// gilt:` comment.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{PolicyId, from_asset, quantity_of, tokens, without_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use contracts_library/authorization.{is_authorized}
use contracts_library/event_triggered/registry
use contracts_library/event_triggered/schedule
use contracts_library/event_triggered/types.{RegistryNode} as lib_types
use gilt/bids.{redeemer_of}
use gilt/bond/certificate
use gilt/manifest.{read_loan, read_manifest}
use gilt/math.{collateral_name}
// gilt: Gilt datum, redeemer and manifest replace the upstream types.
use gilt/types.{
  Advance, BidDatum, Fund, FundCert, GiltCertificateDatum as CertificateDatum,
  GiltManifest, GiltMintingAction as MintingAction, Recover, RecoverCert,
  Register, Retire, Settled,
}

// gilt: compile-time parameters. The upstream `transfer_logic`,
// `third_party_logic`, `vault`, `vault_nft_cs` and `principal` are dropped:
// the frozen stance is read from the GiltManifest and there is no vault
// deposit.
pub type MintingParams {
  MintingParams {
    /// One-shot policy of the GiltManifest NFT.
    manifest_policy: PolicyId,
    /// Policy of the core registry's node NFTs.
    registry_node_cs: PolicyId,
    /// Registration authority and the issuer-triggered path.
    issuer: Credential,
  }
}

/// Dispatch the claimed `MintingAction` to its mode: `Register`, `FundCert`,
/// `Advance`, `Retire` or `RecoverCert`.
///
/// > [!WARNING]
/// > **Fails the transaction** unless exactly one registry node for `account`
/// > is among the reference inputs (among the created outputs for
/// > `Register`). Exactly one certificate is handled per transaction, except
/// > `FundCert`, which mints one per Fund-spent bid.
pub fn validate(
  action: MintingAction,
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  when action is {
    Register -> validate_register(account, self, params)
    // gilt: FundCert replaces Deposit; RecoverCert is new.
    FundCert -> validate_fund_cert(account, self, params)
    Advance -> validate_advance(account, self, params)
    Retire -> validate_retire(account, self, params)
    RecoverCert -> validate_recover_cert(account, self, params)
  }
}

/// Registration (§4.1): exactly one node for this credential is created, its
/// stance pinned to the frozen deployment, and no certificate is minted — so
/// the same registration serves every later deposit. Register-only is enforced
/// by refusing any `cip_policy` entry in `tx.mint`, and in-place node updates
/// are refused by rejecting a governed node among the inputs.
fn validate_register(
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  // gilt: the frozen stance is read from the manifest (reference input).
  let m = read_manifest(self, params.manifest_policy)
  expect [(policy, node)] = registry.governing(
    self.outputs,
    params.registry_node_cs,
    account,
  )
  and {
    quantity_of(self.mint, params.registry_node_cs, policy) == 1,
    pinned_stance(node, policy, m),
    is_authorized(params.issuer, self.extra_signatories, self.withdrawals),
    // Register-only: no token under the governed policy is minted here.
    dict.is_empty(tokens(self.mint, policy)),
    // Refuse in-place node updates: no governed node may be spent.
    list.is_empty(
      registry.governing(
        registry.outputs_of(self.inputs),
        params.registry_node_cs,
        account,
      ),
    ),
  }
}

// gilt: FundCert replaces upstream `validate_deposit`.
/// FundCert (spec/gilt.md §4.7): for every bid input spent with `Fund`, exactly
/// one step-`0` certificate at the PLB, staked to that bid's `owner`, with
/// datum `{ start: loan_start, commit: None, cnt_policy: m.coupon_policy,
/// loan_id }`. The mint under the governed policy is exactly `n` step-`0`
/// units, `n > 0` the number of Fund-spent bids. The bid validator's `Fund`
/// checks the bid wins and pays the borrower; this mode does not read a vault.
fn validate_fund_cert(
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  let m = read_manifest(self, params.manifest_policy)
  let referenced = registry.outputs_of(self.reference_inputs)
  expect [(policy, _)] = registry.governing(
    referenced,
    params.registry_node_cs,
    account,
  )
  let funded = fund_bids(self, m)
  let n = list.length(funded)
  let certs_in = certificate.cert_inputs(self.inputs, policy)
  let certs_out = certificate.cert_outputs(self.outputs, policy)
  and {
    n > 0,
    exactly_n_certs(self, policy, certs_out, n),
    list.is_empty(certs_in),
    match_certs(
      policy,
      list.map(funded, fn(bd) { expected(self, m, bd) }),
      certs_out,
    ),
  }
}

/// Advance (§4.5): burns the certificate's current name, mints the next and
/// requires the step's coupon mint under the certificate's `cnt_policy`. The
/// transfer/third-party path authorises who may run it; the coupon policy
/// validates the coupon's amount, deadline and transition.
fn validate_advance(
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  // gilt: the coupon policy is the manifest's.
  let m = read_manifest(self, params.manifest_policy)
  let referenced = registry.outputs_of(self.reference_inputs)
  expect [(policy, _)] = registry.governing(
    referenced,
    params.registry_node_cs,
    account,
  )
  let certs_in = certificate.cert_inputs(self.inputs, policy)
  let certs_out = certificate.cert_outputs(self.outputs, policy)
  when (certs_in, certs_out) is {
    ([(input, k, d)], [(output, k_out, d_out)]) -> and {
        k_out == k + 1,
        k_out <= 255,
        input.output.address == output.address,
        d_out == d,
        dict.to_pairs(tokens(self.mint, policy)) == [
          Pair(schedule.step_name(k), -1),
          Pair(schedule.step_name(k_out), 1),
        ],
        // gilt: the coupon must be minted under m.coupon_policy.
        d.cnt_policy == m.coupon_policy,
        single_coupon(self.mint, d.cnt_policy),
        authorized_spend(input.output, d, self, params),
      }
    _ -> False
  }
}

/// Retirement (§4.7): the certificate is burned at its current name with no
/// continuation, and the principal coupon mint under the certificate's
/// `cnt_policy` is required. The coupon policy validates the maturity window,
/// the final step and the `principal` amount.
fn validate_retire(
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  // gilt: the coupon policy is the manifest's (symmetry with Advance).
  let m = read_manifest(self, params.manifest_policy)
  let referenced = registry.outputs_of(self.reference_inputs)
  expect [(policy, _)] = registry.governing(
    referenced,
    params.registry_node_cs,
    account,
  )
  let certs_in = certificate.cert_inputs(self.inputs, policy)
  let certs_out = certificate.cert_outputs(self.outputs, policy)
  when certs_in is {
    [(input, k, d)] -> and {
        list.is_empty(certs_out),
        dict.to_pairs(tokens(self.mint, policy)) == [
          Pair(schedule.step_name(k), -1),
        ],
        // gilt: the coupon must be minted under m.coupon_policy.
        d.cnt_policy == m.coupon_policy,
        single_coupon(self.mint, d.cnt_policy),
        authorized_spend(input.output, d, self, params),
      }
    _ -> False
  }
}

// gilt: RecoverCert is new.
/// RecoverCert (spec/gilt.md §4.15): the holder burns one certificate at its
/// current name (any step) with no continuation and no coupon, while the
/// loan's Collateral UTxO is spent with `Recover`. The collateral validator
/// pays the holder's share and decrements `live`.
fn validate_recover_cert(
  account: Credential,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  let m = read_manifest(self, params.manifest_policy)
  let referenced = registry.outputs_of(self.reference_inputs)
  expect [(policy, _)] = registry.governing(
    referenced,
    params.registry_node_cs,
    account,
  )
  let certs_in = certificate.cert_inputs(self.inputs, policy)
  let certs_out = certificate.cert_outputs(self.outputs, policy)
  when certs_in is {
    [(input, k, d)] -> and {
        list.is_empty(certs_out),
        dict.to_pairs(tokens(self.mint, policy)) == [
          Pair(schedule.step_name(k), -1),
        ],
        holder_authorized(input.output, self),
        collateral_recovers(self, m, d.loan_id),
        // gilt: no coupon may be minted alongside a recovery (e.g. a
        // graduation coupon for the burned certificate); burns stay allowed.
        no_coupon_minted(self, m),
      }
    _ -> False
  }
}

// --------------------------------------------------------------- Register

/// The registered node pins the frozen stance (§4.1): our name-monotone
/// transfer logic, our issuer-triggered third-party logic, the `empty_vkey`
/// unfracking hook (forbidden) and empty global state, with `key` equal to the
/// governed policy id.
fn pinned_stance(node: RegistryNode, policy: PolicyId, m: GiltManifest) -> Bool {
  and {
    node.key == policy,
    // gilt: transfer and third-party hashes come from the manifest.
    node.transfer_logic_script == Script(m.transfer),
    node.third_party_logic_script == Script(m.third_party),
    node.unfracking_logic_script == VerificationKey(#""),
    node.global_state_cs == #"",
  }
}

// --------------------------------------------------------------- FundCert
// gilt: this section replaces the upstream Deposit helpers (vault_continues,
// is_vault, vault_cnt, upper_bound).

/// The datum of every bid input at `m.bid` that holds its loan's bid token and
/// is spent with `Fund` in this transaction.
fn fund_bids(self: Transaction, m: GiltManifest) -> List<BidDatum> {
  let fund: Data = Fund
  list.filter_map(
    self.inputs,
    fn(i) {
      if and {
        i.output.address.payment_credential == Script(m.bid),
        redeemer_of(self, i.output_reference) == Some(fund),
      } {
        expect InlineDatum(raw) = i.output.datum
        expect bd: BidDatum = raw
        if quantity_of(i.output.value, m.bid, bd.loan_id) == 1 {
          Some(bd)
        } else {
          None
        }
      } else {
        None
      }
    },
  )
}

/// Exactly `n` certificate outputs, and the governed mint is exactly `n`
/// step-`0` units.
fn exactly_n_certs(
  self: Transaction,
  policy: PolicyId,
  certs_out: List<(Output, Int, CertificateDatum)>,
  n: Int,
) -> Bool {
  and {
    list.length(certs_out) == n,
    dict.to_pairs(tokens(self.mint, policy)) == [Pair(schedule.step_name(0), n)],
  }
}

/// The certificate a funded bid must receive: its PLB address (stake = the
/// bid's `owner`) and its exact datum.
fn expected(
  self: Transaction,
  m: GiltManifest,
  bd: BidDatum,
) -> (Address, CertificateDatum) {
  let loan = read_loan(self, m, bd.loan_id)
  expect Settled { loan_start, .. } = loan.phase
  (
    Address {
      payment_credential: Script(m.plb),
      stake_credential: Some(Inline(bd.owner)),
    },
    CertificateDatum {
      start: loan_start,
      commit: None,
      cnt_policy: m.coupon_policy,
      loan_id: bd.loan_id,
    },
  )
}

/// Pair every expectation with a distinct step-`0` certificate output. With
/// `exactly_n_certs` (as many outputs as expectations) this is a bijection.
fn match_certs(
  policy: PolicyId,
  wanted: List<(Address, CertificateDatum)>,
  certs: List<(Output, Int, CertificateDatum)>,
) -> Bool {
  when wanted is {
    [] -> True
    [(address, datum), ..rest] ->
      when
        remove_first(
          certs,
          fn(c) {
            let (output, k, d) = c
            and {
              k == 0,
              output.address == address,
              d == datum,
              // The keeper builds Fund: the cert UTxO carries nothing but its
              // one step-0 unit and ADA (no foreign token that could brick
              // its transfer) and no reference script.
              without_lovelace(output.value) == from_asset(
                policy,
                schedule.step_name(0),
                1,
              ),
              output.reference_script == None,
            }
          },
        )
      is {
        Some(remaining) -> match_certs(policy, rest, remaining)
        None -> False
      }
  }
}

fn remove_first(xs: List<a>, predicate: fn(a) -> Bool) -> Option<List<a>> {
  when xs is {
    [] -> None
    [x, ..rest] ->
      if predicate(x) {
        Some(rest)
      } else {
        when remove_first(rest, predicate) is {
          Some(r) -> Some([x, ..r])
          None -> None
        }
      }
  }
}

// ------------------------------------------------------------ RecoverCert
// gilt: this section is new.

/// The certificate's holder (its inline stake credential) authorises the
/// recovery. The issuer path is not admitted: the collateral share goes to
/// the caller.
fn holder_authorized(output: Output, self: Transaction) -> Bool {
  when output.address.stake_credential is {
    Some(Inline(c)) ->
      is_authorized(c, self.extra_signatories, self.withdrawals)
    _ -> False
  }
}

/// The loan's Collateral UTxO (collateral NFT at `m.collateral`) is spent with
/// `Recover` in this transaction.
fn collateral_recovers(
  self: Transaction,
  m: GiltManifest,
  loan_id: ByteArray,
) -> Bool {
  let recover: Data = Recover
  list.any(
    self.inputs,
    fn(i: Input) {
      and {
        i.output.address.payment_credential == Script(m.collateral),
        quantity_of(i.output.value, m.auction, collateral_name(loan_id)) == 1,
        redeemer_of(self, i.output_reference) == Some(recover),
      }
    },
  )
}

/// No positive quantity under `m.coupon_policy` in this transaction's mint.
fn no_coupon_minted(self: Transaction, m: GiltManifest) -> Bool {
  list.all(dict.values(tokens(self.mint, m.coupon_policy)), fn(q) { q < 0 })
}

// ------------------------------------------------------ Advance / Retire

/// Exactly one positive coupon unit (quantity `1`) under the certificate's
/// `cnt_policy` (any name; the coupon policy validates it). This is the
/// presence rule: no advance or retirement can skip its coupon.
fn single_coupon(mint, cnt: PolicyId) -> Bool {
  when dict.to_pairs(tokens(mint, cnt)) is {
    [Pair(_, 1)] -> True
    _ -> False
  }
}

/// The spend is authorised by the certificate's holder (its inline stake
/// credential) or by the issuer when the certificate commits a payment
/// credential (§4.5, §4.7).
fn authorized_spend(
  output: Output,
  d: CertificateDatum,
  self: Transaction,
  params: MintingParams,
) -> Bool {
  let holder_ok = when output.address.stake_credential is {
    Some(Inline(c)) ->
      is_authorized(c, self.extra_signatories, self.withdrawals)
    _ -> False
  }
  let issuer_ok = when d.commit is {
    Some(_) ->
      is_authorized(params.issuer, self.extra_signatories, self.withdrawals)
    None -> False
  }
  holder_ok || issuer_ok
}
