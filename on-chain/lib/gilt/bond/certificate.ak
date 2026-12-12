//// Certificate helpers for the event-triggered assets substandard: locating
//// certificate UTxOs and decoding their inline state (spec §3.3, I8).
////
//// Every certificate UTxO carries exactly one unit of exactly one
//// step-shaped name under the governed policy; ownership is its inline stake
//// credential. These helpers scan inputs/outputs without positional
//// assumptions.

// Forked for Gilt from input-output-hk/contracts-library-aiken v0.2.0,
// lib/contracts_library/event_triggered/certificate.ak.
// Copyright 2026 Input Output (Hong Kong) Ltd. Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0). Every change from upstream is
// marked with a `// gilt:` comment.

use aiken/collection/dict
use aiken/collection/list
use cardano/assets.{PolicyId, tokens}
use cardano/transaction.{InlineDatum, Input, Output}
use contracts_library/event_triggered/schedule
// gilt: the certificate datum is GiltCertificateDatum (adds `loan_id`). The
// upstream decoder rejects the extra field, so this module cannot be reused.
use gilt/types.{GiltCertificateDatum as CertificateDatum}

/// Parse an output as a certificate UTxO: exactly one unit of exactly one
/// step-shaped name under `policy`, with an inline `CertificateDatum`. Any
/// other token shape under the policy, or a non-inline datum, is not a
/// certificate (`None`).
///
/// > [!CAUTION]
/// > Only the token shape and datum are checked, not the address, and outputs
/// > holding the governed token in any other shape are silently skipped: an
/// > empty result does not prove that no governed token is present. Pair the
/// > result with an exact mint check under `policy`, and pass an
/// > authenticated `policy`.
///
/// > [!WARNING]
/// > An output with the certificate token shape whose inline datum does not
/// > decode as `CertificateDatum` **fails the transaction** rather than
/// > returning `None`.
pub fn cert_of(
  output: Output,
  policy: PolicyId,
) -> Option<(Int, CertificateDatum)> {
  when tokens(output.value, policy) |> dict.to_pairs() is {
    [Pair(name, 1)] ->
      when schedule.step_of_name(name) is {
        Some(k) ->
          when output.datum is {
            InlineDatum(data) -> {
              expect d: CertificateDatum = data
              Some((k, d))
            }
            _ -> None
          }
        None -> None
      }
    _ -> None
  }
}

/// Every input that parses as a certificate, as `(input, step, datum)`.
///
/// > [!CAUTION]
/// > Inherits the caveats of [`cert_of`](#cert_of).
pub fn cert_inputs(
  inputs: List<Input>,
  policy: PolicyId,
) -> List<(Input, Int, CertificateDatum)> {
  list.filter_map(
    inputs,
    fn(input) {
      when cert_of(input.output, policy) is {
        Some((k, d)) -> Some((input, k, d))
        None -> None
      }
    },
  )
}

/// Every output that parses as a certificate, as `(output, step, datum)`.
///
/// > [!CAUTION]
/// > Inherits the caveats of [`cert_of`](#cert_of).
pub fn cert_outputs(
  outputs: List<Output>,
  policy: PolicyId,
) -> List<(Output, Int, CertificateDatum)> {
  list.filter_map(
    outputs,
    fn(output) {
      when cert_of(output, policy) is {
        Some((k, d)) -> Some((output, k, d))
        None -> None
      }
    },
  )
}
