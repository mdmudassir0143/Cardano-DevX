use cardano/assets.{add, from_lovelace}
use cardano/transaction.{InlineDatum, NoDatum, Output}
use gilt/fixtures.{addr, outref}
use gilt/payout.{asset_tagged, paid_tagged}
use gilt/types.{PayoutTag}

fn tagged(to, lovelace, source) -> Output {
  let tag: Data = PayoutTag { source }
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

test paid_tagged_counts_only_matching_tag_and_address() {
  let outs = [
    tagged(addr(1), 5, outref(1)),
    tagged(addr(1), 7, outref(1)),
    tagged(addr(1), 100, outref(2)),
    tagged(addr(2), 100, outref(1)),
    Output {
      address: addr(1),
      value: from_lovelace(100),
      datum: NoDatum,
      reference_script: None,
    },
  ]
  paid_tagged(outs, addr(1), outref(1)) == 12
}

test asset_tagged_counts_matching_tag_at_any_address() {
  let with_asset = fn(o: Output, q: Int) {
    Output { ..o, value: o.value |> add(#"f0", "c", q) }
  }
  let outs = [
    with_asset(tagged(addr(1), 1, outref(1)), 3),
    with_asset(tagged(addr(2), 1, outref(1)), 4),
    with_asset(tagged(addr(1), 1, outref(2)), 100),
    Output {
      address: addr(1),
      value: from_lovelace(1) |> add(#"f0", "c", 100),
      datum: NoDatum,
      reference_script: None,
    },
  ]
  asset_tagged(outs, outref(1), #"f0", "c") == 7
}
