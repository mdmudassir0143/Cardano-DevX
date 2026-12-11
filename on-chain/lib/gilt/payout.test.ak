use cardano/assets.{from_lovelace}
use cardano/transaction.{InlineDatum, NoDatum, Output}
use gilt/fixtures.{addr, outref}
use gilt/payout.{paid_tagged}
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
  let outs =
    [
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
