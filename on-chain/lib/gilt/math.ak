//// Pure math for Gilt: identity, commitments, histogram, uniform-rate clearing,
//// coupon schedule and fee arithmetic. No transaction access here.

use aiken/cbor
use aiken/crypto.{blake2b_224, blake2b_256}
use aiken/primitive/bytearray
use aiken/primitive/int as prim_int
use cardano/address.{Credential, Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference}
use gilt/types.{CommitPreimage}

pub const year_ms = 31_536_000_000

/// `blake2b_224(cbor.serialise(seed))`.
pub fn loan_id(seed: OutputReference) -> ByteArray {
  blake2b_224(cbor.serialise(seed))
}

pub fn preimage_bytes(p: CommitPreimage) -> ByteArray {
  cbor.serialise(p)
}

/// `blake2b_256(cbor.serialise(CommitPreimage))`.
pub fn commitment(p: CommitPreimage) -> ByteArray {
  blake2b_256(preimage_bytes(p))
}

/// Policy of the eligibility tokens minted by the Settings `attestor`
/// (Midnight add-on). A key attestor mints under the native script
/// `ScriptPubkey(key)`, whose hash is `blake2b_224(0x00 ++ cbor([0, key]))`
/// (0x00: the native-script language tag; `82 00 58 1c`: CBOR array(2),
/// uint 0, bytes(28)). A script attestor's hash is the policy itself.
pub fn attestation_policy(attestor: Credential) -> PolicyId {
  when attestor is {
    VerificationKey(k) -> blake2b_224(bytearray.concat(#"008200581c", k))
    Script(h) -> h
  }
}

/// Asset name of a borrower's eligibility token: its credential hash.
pub fn attestation_name(borrower: Credential) -> AssetName {
  when borrower is {
    VerificationKey(h) -> h
    Script(h) -> h
  }
}

/// Add one lot at `rate` to the ascending histogram. Returns the new histogram
/// and the sequence number of this bid among bids at the same rate (0-based).
pub fn record(histogram: Pairs<Int, Int>, rate: Int) -> (Pairs<Int, Int>, Int) {
  when histogram is {
    [] -> ([Pair(rate, 1)], 0)
    [Pair(r, n), ..rest] ->
      if rate == r {
        ([Pair(r, n + 1), ..rest], n)
      } else if rate < r {
        ([Pair(rate, 1), Pair(r, n), ..rest], 0)
      } else {
        let (tail, seq) = record(rest, rate)
        ([Pair(r, n), ..tail], seq)
      }
  }
}

pub type Clearing {
  Fail
  Clear { rate_bps: Int, accepted: Int, take_at_rate: Int }
}

/// Uniform-price clearing. Walk rates ascending; the clearing rate is the first
/// rate where cumulative lots reach `target`. If demand never reaches `target`,
/// accept everything at the highest revealed rate, provided total >= `min_fill`.
pub fn clear(histogram: Pairs<Int, Int>, target: Int, min_fill: Int) -> Clearing {
  do_clear(histogram, target, min_fill, 0)
}

fn do_clear(
  histogram: Pairs<Int, Int>,
  target: Int,
  min_fill: Int,
  cumulative: Int,
) -> Clearing {
  when histogram is {
    [] -> Fail
    [Pair(rate, n)] ->
      if cumulative + n >= target {
        Clear {
          rate_bps: rate,
          accepted: target,
          take_at_rate: target - cumulative,
        }
      } else if cumulative + n >= min_fill {
        Clear { rate_bps: rate, accepted: cumulative + n, take_at_rate: n }
      } else {
        Fail
      }
    [Pair(rate, n), ..rest] ->
      if cumulative + n >= target {
        Clear {
          rate_bps: rate,
          accepted: target,
          take_at_rate: target - cumulative,
        }
      } else {
        do_clear(rest, target, min_fill, cumulative + n)
      }
  }
}

/// Does the bid at (`rate`, `seq`) win under clearing `c`?
pub fn wins(rate: Int, seq: Int, c: Clearing) -> Bool {
  when c is {
    Fail -> False
    Clear { rate_bps, take_at_rate, .. } ->
      rate < rate_bps || rate == rate_bps && seq < take_at_rate
  }
}

/// Per-lot coupon per interval, floor.
pub fn coupon(lot: Int, rate_bps: Int, interval_ms: Int) -> Int {
  lot * rate_bps * interval_ms / ( 10_000 * year_ms )
}

/// Cumulative amount due after `k` of `periods` intervals.
pub fn due(k: Int, periods: Int, accepted: Int, coupon: Int, lot: Int) -> Int {
  accepted * coupon * k + if k == periods {
    accepted * lot
  } else {
    0
  }
}

pub fn fee(lot: Int, fee_bps: Int) -> Int {
  lot * fee_bps / 10_000
}

pub fn penalty(lot: Int, penalty_bps: Int) -> Int {
  lot * penalty_bps / 10_000
}

/// Equal share of `remaining` among `live` claimants; the last takes the rest.
pub fn share(remaining: Int, live: Int) -> Int {
  if live == 1 {
    remaining
  } else {
    remaining / live
  }
}

/// `take(loan_id, 16) ++ decimal_ascii(amount)`.
pub fn coupon_name(loan_id: ByteArray, amount: Int) -> AssetName {
  bytearray.concat(
    bytearray.take(loan_id, 16),
    bytearray.from_string(prim_int.to_string(amount)),
  )
}

/// Inverse of `coupon_name`: `Some(amount)` only for this loan's canonical
/// positive decimal encoding.
pub fn decode_coupon(loan_id: ByteArray, name: AssetName) -> Option<Int> {
  let prefix = bytearray.take(loan_id, 16)
  if bytearray.starts_with(name, prefix) {
    let digits = bytearray.drop(name, 16)
    when prim_int.from_utf8(digits) is {
      Some(n) ->
        if n > 0 && coupon_name(loan_id, n) == name {
          Some(n)
        } else {
          None
        }
      None -> None
    }
  } else {
    None
  }
}

pub fn auction_name(id: ByteArray) -> AssetName {
  bytearray.concat(#"61", id)
}

pub fn vault_name(id: ByteArray) -> AssetName {
  bytearray.concat(#"76", id)
}

pub fn collateral_name(id: ByteArray) -> AssetName {
  bytearray.concat(#"63", id)
}
