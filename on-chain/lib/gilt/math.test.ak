use aiken/collection/list
use aiken/fuzz
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/transaction.{OutputReference}
use gilt/math.{
  Clear, Clearing, Fail, attestation_name, attestation_policy, clear, commitment,
  coupon, coupon_name, decode_coupon, due, loan_id, record, share, wins,
}
use gilt/types.{CommitPreimage}

fn base_preimage() -> CommitPreimage {
  CommitPreimage {
    loan_id: bytearray.replicate(28, 1),
    rate_bps: 800,
    salt: bytearray.replicate(32, 2),
    owner: VerificationKey(bytearray.replicate(28, 3)),
  }
}

test commitment_changes_with_each_field() {
  let base = base_preimage()
  let h = commitment(base)
  and {
    h != commitment(
      CommitPreimage { ..base, loan_id: bytearray.replicate(28, 9) },
    ),
    h != commitment(CommitPreimage { ..base, rate_bps: 801 }),
    h != commitment(CommitPreimage { ..base, salt: bytearray.replicate(32, 9) }),
    h != commitment(
      CommitPreimage {
        ..base,
        owner: VerificationKey(bytearray.replicate(28, 9)),
      },
    ),
    h == commitment(base),
    bytearray.length(h) == 32,
  }
}

test commitment_vector() {
  let p = base_preimage()
  let cbor_hex = bytearray.to_hex(cbor_of(p))
  trace @"commit_preimage_cbor": cbor_hex
  trace @"commitment": bytearray.to_hex(commitment(p))
  and {
    cbor_hex == @"D8799F581C0101010101010101010101010101010101010101010101010101010119032058200202020202020202020202020202020202020202020202020202020202020202D8799F581C03030303030303030303030303030303030303030303030303030303FFFF",
    bytearray.to_hex(commitment(p)) == @"EC0D577EC7E13055EE1CE3F756A8DB5D2F559CEFD413BBAADA7290071D42B990",
  }
}

fn cbor_of(p: CommitPreimage) -> ByteArray {
  math.preimage_bytes(p)
}

test loan_id_vector() {
  let seed = OutputReference {
    transaction_id: bytearray.replicate(32, 4),
    output_index: 1,
  }
  let id = loan_id(seed)
  trace @"loan_id": bytearray.to_hex(id)
  trace @"auction_name": bytearray.to_hex(math.auction_name(id))
  bytearray.length(id) == 28 && bytearray.to_hex(id) == @"99FA4B2587A87AAFAADD6F73640EF0BF31264EE4EF1C2360CB873F55"
}

test names_are_prefixed() {
  let id = bytearray.replicate(28, 7)
  and {
    math.auction_name(id) == bytearray.concat(#"61", id),
    math.vault_name(id) == bytearray.concat(#"76", id),
    math.collateral_name(id) == bytearray.concat(#"63", id),
  }
}

test record_assigns_seq_and_keeps_sorted() {
  let (h1, s1) = record([], 300)
  let (h2, s2) = record(h1, 200)
  let (h3, s3) = record(h2, 300)
  and {
    s1 == 0,
    s2 == 0,
    s3 == 1,
    h3 == [Pair(200, 1), Pair(300, 2)],
  }
}

test clearing_oversubscribed_marginal_take() {
  clear([Pair(100, 2), Pair(150, 3), Pair(200, 4)], 4, 1) == Clear {
    rate_bps: 150,
    accepted: 4,
    take_at_rate: 2,
  }
}

test clearing_exact_fill() {
  clear([Pair(100, 2), Pair(150, 2)], 4, 1) == Clear {
    rate_bps: 150,
    accepted: 4,
    take_at_rate: 2,
  }
}

test clearing_undersubscribed_accepts_all_at_max_revealed() {
  clear([Pair(100, 1), Pair(200, 1)], 5, 2) == Clear {
    rate_bps: 200,
    accepted: 2,
    take_at_rate: 1,
  }
}

test clearing_below_min_fill_fails() {
  clear([Pair(100, 1)], 5, 2) == Fail
}

test clearing_empty_fails() {
  clear([], 5, 1) == Fail
}

test wins_rules() {
  let c = Clear { rate_bps: 150, accepted: 4, take_at_rate: 2 }
  and {
    wins(100, 1, c),
    wins(150, 1, c),
    !wins(150, 2, c),
    !wins(200, 0, c),
    !wins(100, 0, Fail),
  }
}

test coupon_example() {
  coupon(100_000_000, 1200, 2_628_000_000) == 1_000_000
}

test due_final_includes_principal() {
  and {
    due(3, 3, 4, 1_000_000, 100_000_000) == 412_000_000,
    due(1, 3, 4, 1_000_000, 100_000_000) == 4_000_000,
  }
}

test fee_and_penalty_floor() {
  and {
    math.fee(100_000_000, 25) == 250_000,
    math.fee(999, 25) == 2,
    math.penalty(100_000_000, 1000) == 10_000_000,
  }
}

test share_last_takes_remainder() {
  share(10, 3) == 3 && share(4, 1) == 4
}

test coupon_name_roundtrip() {
  let id = bytearray.replicate(28, 5)
  let other = bytearray.replicate(28, 6)
  let name = coupon_name(id, 4_000_000)
  and {
    decode_coupon(id, name) == Some(4_000_000),
    decode_coupon(other, name) == None,
    decode_coupon(id, bytearray.concat(bytearray.take(id, 16), #"3031")) == None,
    decode_coupon(id, bytearray.take(id, 16)) == None,
  }
}

fn bids_fuzzer() -> Fuzzer<(List<Int>, Int, Int)> {
  fuzz.tuple3(
    fuzz.list_between(fuzz.int_between(1, 6), 0, 20),
    fuzz.int_between(1, 10),
    fuzz.int_between(1, 5),
  )
}

test prop_clearing_accepts_exactly_min_target_total(input via bids_fuzzer()) {
  let (rates, target, min_fill) = input
  let (histogram, bids) = list.foldl(
    rates,
    ([], []),
    fn(rate, acc) {
      let (h, bs) = acc
      let (h2, seq) = record(h, rate)
      (h2, [(rate, seq), ..bs])
    },
  )
  let total = list.length(rates)
  let c: Clearing = clear(histogram, target, min_fill)
  let winners = list.count(bids, fn(b) { wins(b.1st, b.2nd, c) })
  when c is {
    Fail -> total < min_fill && winners == 0
    Clear { accepted, .. } ->
      accepted == if total < target {
        total
      } else {
        target
      } && winners == accepted
  }
}

// ------------------------------------------------------------ attestation

// Golden vector: MeshJS `resolveNativeScriptHash({ type: "sig", keyHash })`
// for keyHash = 0x07 ++ 27 zero bytes (fixtures.key(7)).
test attestation_policy_key_matches_native_sig_script_hash() {
  attestation_policy(
    VerificationKey(bytearray.push(bytearray.replicate(27, 0), 7)),
  ) == #"221a4a581c3c983ee2ffe95fd47c1c468f31d40a6454f6b3b2496db8"
}

test attestation_policy_script_is_the_script_hash() {
  let h = bytearray.replicate(28, 9)
  attestation_policy(Script(h)) == h
}

test attestation_name_is_the_credential_hash() {
  let h = bytearray.replicate(28, 4)
  attestation_name(VerificationKey(h)) == h && attestation_name(Script(h)) == h
}
