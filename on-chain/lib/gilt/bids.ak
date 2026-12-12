//// Sealed-bid inputs of one loan in the canonical order shared by the auction
//// (histogram fold) and the bid validator (seq assignment). Keeping one
//// implementation guarantees both sides replay the same sequence.

use aiken/collection/list
use aiken/collection/pairs
use aiken/primitive/bytearray
use aiken/primitive/int
use cardano/address.{Script}
use cardano/transaction.{
  InlineDatum, Input, OutputReference, Spend, Transaction,
}
use gilt/types.{BidAction, BidDatum, GiltManifest, Reveal, Sealed}

/// Ascending by `transaction_id` bytes, then `output_index`.
pub fn outref_compare(a: OutputReference, b: OutputReference) -> Ordering {
  when bytearray.compare(a.transaction_id, b.transaction_id) is {
    Equal -> int.compare(a.output_index, b.output_index)
    other -> other
  }
}

/// Redeemer the transaction supplies for spending `ref`, if any.
pub fn redeemer_of(self: Transaction, ref: OutputReference) -> Option<Data> {
  pairs.get_first(self.redeemers, Spend(ref))
}

/// A Sealed bid of loan `id` held at the bid script.
pub fn is_sealed_bid_of(i: Input, m: GiltManifest, id: ByteArray) -> Bool {
  if i.output.address.payment_credential == Script(m.bid) {
    expect InlineDatum(raw) = i.output.datum
    expect bd: BidDatum = raw
    bd.loan_id == id && when bd.state is {
      Sealed { .. } -> True
      _ -> False
    }
  } else {
    False
  }
}

/// The rate a Sealed bid input is being revealed at (its `Reveal` redeemer).
pub fn revealed_rate(self: Transaction, i: Input) -> Int {
  expect Some(raw) = redeemer_of(self, i.output_reference)
  expect action: BidAction = raw
  expect Reveal { rate_bps, .. } = action
  rate_bps
}

/// All Sealed bid inputs of loan `id`, in canonical (outref ascending) order.
pub fn sealed_sorted(
  self: Transaction,
  m: GiltManifest,
  id: ByteArray,
) -> List<Input> {
  list.sort(
    list.filter(self.inputs, fn(i) { is_sealed_bid_of(i, m, id) }),
    fn(a, b) { outref_compare(a.output_reference, b.output_reference) },
  )
}
