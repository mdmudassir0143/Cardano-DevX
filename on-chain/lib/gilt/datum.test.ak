//// Golden CBOR of one instance of every Gilt datum/redeemer type, as
//// `cbor.serialise` produces it. The off-chain codecs
//// (off-chain/src/gilt/datum.test.ts) pin the same hex: keep both in step.

use aiken/cbor
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/transaction.{OutputReference}
use contracts_library/event_triggered/types.{Payout} as lib_types
use gilt/fixtures.{addr, key, manifest, params}
use gilt/types.{
  Advance, AuctionDatum, BidDatum, Bidding, BurnBid, CancelAuction, Close,
  CollateralDatum, CountFunding, CreateAuction, Defaulted, Fund, FundCert,
  GiltAction, GiltCertificateDatum, GiltParams, GiltVaultDatum, Locked, MintBid,
  PayoutTag, ProtocolSettings, RecordReveal, Recover, RecoverCert, Redeem,
  Refund, Register, Release, Released, Repay, Retire, Reveal, Revealed,
  Revealing, Sealed, SettleUnrevealed, Settled, SweepLeftover, Terms,
  TriggerDefault,
}

fn hex(d: Data) -> String {
  bytearray.to_hex(cbor.serialise(d))
}

fn id() -> ByteArray {
  bytearray.replicate(28, 0x11)
}

/// Base address with an inline script stake credential.
fn staked() -> Address {
  Address {
    payment_credential: Script(key(7)),
    stake_credential: Some(Inline(VerificationKey(key(8)))),
  }
}

fn terms() -> Terms {
  Terms {
    borrower: Script(key(1)),
    payout: staked(),
    lot: 100_000_000,
    target_lots: 4,
    min_fill_lots: 2,
    max_rate_bps: 2000,
    tick_bps: 25,
    interval_ms: 2_628_000_000,
    periods: 3,
    grace_ms: 86_400_000,
    funding_window_ms: 3_600_000,
    commit_deadline: 1_700_000_000_000,
    reveal_deadline: 1_700_003_600_000,
    collateral: (
      #"c0ffee00000000000000000000000000000000000000000000000000",
      "gov",
      5000,
    ),
    attestation: Some((key(9), "kyc")),
    fee_bps: 25,
    fee_address: addr(200),
    penalty_bps: 1000,
    sweep_delay_ms: 604_800_000,
  }
}

fn auction(phase) -> AuctionDatum {
  AuctionDatum { loan_id: id(), terms: terms(), phase }
}

fn seed() -> OutputReference {
  OutputReference {
    transaction_id: bytearray.replicate(32, 0x22),
    output_index: 3,
  }
}

fn check(label: String, d: Data, expected: String) -> Bool {
  let h = hex(d)
  trace label: h
  h == expected
}

test golden_protocol_settings() {
  let p: Data = ProtocolSettings {
    gilt: GiltParams {
      ..params(),
      paused: True,
      attestor: Some(Script(key(5))),
    },
  }
  check(
    @"protocol_settings",
    p,
    @"D8799FD8799F1819D8799FD8799F581CC8000000000000000000000000000000000000000000000000000000FFD87A80FF1903E818191901901A0036EE801A0036EE801A0036EE801A05265C001A240C8400D87A80D8799FD87A9F581C05000000000000000000000000000000000000000000000000000000FFFFD87980FFFF",
  )
}

test golden_manifest() {
  check(
    @"manifest",
    manifest(),
    @"D8799F581CA1000000000000000000000000000000000000000000000000000000581CB1000000000000000000000000000000000000000000000000000000581CE1000000000000000000000000000000000000000000000000000000581CE2000000000000000000000000000000000000000000000000000000581CE3000000000000000000000000000000000000000000000000000000581CE4000000000000000000000000000000000000000000000000000000581CE5000000000000000000000000000000000000000000000000000000581CC1000000000000000000000000000000000000000000000000000000581CD1000000000000000000000000000000000000000000000000000000581CE6000000000000000000000000000000000000000000000000000000581CE7000000000000000000000000000000000000000000000000000000581CBB0000000000000000000000000000000000000000000000000000004873657474696E6773FF",
  )
}

test golden_auction_bidding() {
  check(
    @"auction_bidding",
    auction(Bidding),
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D8799FD87A9F581C01000000000000000000000000000000000000000000000000000000FFD8799FD87A9F581C07000000000000000000000000000000000000000000000000000000FFD8799FD8799FD8799F581C08000000000000000000000000000000000000000000000000000000FFFFFFFF1A05F5E10004021907D018191A9CA41900031A05265C001A0036EE801B0000018BCFE568001B0000018BD01C56809F581CC0FFEE0000000000000000000000000000000000000000000000000043676F76191388FFD8799F9F581C09000000000000000000000000000000000000000000000000000000436B7963FFFF1819D8799FD8799F581CC8000000000000000000000000000000000000000000000000000000FFD87A80FF1903E81A240C8400FFD87980FF",
  )
}

test golden_auction_revealing() {
  check(
    @"auction_revealing",
    auction(Revealing { histogram: [Pair(100, 2), Pair(150, 1)] }),
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D8799FD87A9F581C01000000000000000000000000000000000000000000000000000000FFD8799FD87A9F581C07000000000000000000000000000000000000000000000000000000FFD8799FD8799FD8799F581C08000000000000000000000000000000000000000000000000000000FFFFFFFF1A05F5E10004021907D018191A9CA41900031A05265C001A0036EE801B0000018BCFE568001B0000018BD01C56809F581CC0FFEE0000000000000000000000000000000000000000000000000043676F76191388FFD8799F9F581C09000000000000000000000000000000000000000000000000000000436B7963FFFF1819D8799FD8799F581CC8000000000000000000000000000000000000000000000000000000FFD87A80FF1903E81A240C8400FFD87A9FA2186402189601FFFF",
  )
}

test golden_auction_settled() {
  check(
    @"auction_settled",
    auction(
      Settled {
        rate_bps: 150,
        accepted: 3,
        take_at_rate: 1,
        coupon: 1_250_000,
        loan_start: 1_700_007_200_000,
      },
    ),
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D8799FD87A9F581C01000000000000000000000000000000000000000000000000000000FFD8799FD87A9F581C07000000000000000000000000000000000000000000000000000000FFD8799FD8799FD8799F581C08000000000000000000000000000000000000000000000000000000FFFFFFFF1A05F5E10004021907D018191A9CA41900031A05265C001A0036EE801B0000018BCFE568001B0000018BD01C56809F581CC0FFEE0000000000000000000000000000000000000000000000000043676F76191388FFD8799F9F581C09000000000000000000000000000000000000000000000000000000436B7963FFFF1819D8799FD8799F581CC8000000000000000000000000000000000000000000000000000000FFD87A80FF1903E81A240C8400FFD87D9F189603011A001312D01B0000018BD0534500FFFF",
  )
}

test golden_auction_actions() {
  let a: Data = CreateAuction { seed: seed() }
  let b: Data = CancelAuction
  let c: Data = RecordReveal
  let d: Data = Close
  check(
    @"auction_actions",
    [a, b, c, d],
    @"9FD8799FD8799F5820222222222222222222222222222222222222222222222222222222222222222203FFFFD87A80D87B80D87C80FF",
  )
}

test golden_bid_sealed() {
  check(
    @"bid_sealed",
    BidDatum {
      loan_id: id(),
      owner: VerificationKey(key(3)),
      refund: staked(),
      state: Sealed { commitment: bytearray.replicate(32, 0x33) },
    },
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D8799F581C03000000000000000000000000000000000000000000000000000000FFD8799FD87A9F581C07000000000000000000000000000000000000000000000000000000FFD8799FD8799FD8799F581C08000000000000000000000000000000000000000000000000000000FFFFFFFFD8799F58203333333333333333333333333333333333333333333333333333333333333333FFFF",
  )
}

test golden_bid_revealed() {
  check(
    @"bid_revealed",
    BidDatum {
      loan_id: id(),
      owner: Script(key(4)),
      refund: addr(4),
      state: Revealed { rate_bps: 150, seq: 2 },
    },
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D87A9F581C04000000000000000000000000000000000000000000000000000000FFD8799FD8799F581C04000000000000000000000000000000000000000000000000000000FFD87A80FFD87A9F189602FFFF",
  )
}

test golden_bid_actions() {
  let a: Data = Reveal { rate_bps: 150, salt: bytearray.replicate(32, 0x44) }
  let b: Data = Fund
  let c: Data = Refund
  let d: Data = SettleUnrevealed
  let e: Data = MintBid
  let f: Data = BurnBid
  check(
    @"bid_actions",
    [a, b, c, d, e, f],
    @"9FD8799F189658204444444444444444444444444444444444444444444444444444444444444444FFD87A80D87B80D87C80D87980D87A80FF",
  )
}

test golden_vault() {
  check(
    @"vault",
    GiltVaultDatum { loan_id: id(), paid: 12_000_000 },
    @"D8799F581C111111111111111111111111111111111111111111111111111111111A00B71B00FF",
  )
}

test golden_vault_actions() {
  let a: Data = Repay
  let b: Data = Redeem {
    payouts: [
      Payout { address: staked(), amount: 101_250_000 },
      Payout { address: addr(6), amount: 1 },
    ],
  }
  let c: Data = SweepLeftover
  check(
    @"vault_actions",
    [a, b, c],
    @"9FD87980D87A9F9FD8799FD8799FD87A9F581C07000000000000000000000000000000000000000000000000000000FFD8799FD8799FD8799F581C08000000000000000000000000000000000000000000000000000000FFFFFFFF1A0608F3D0FFD8799FD8799FD8799F581C06000000000000000000000000000000000000000000000000000000FFD87A80FF01FFFFFFD87B80FF",
  )
}

test golden_collateral_locked() {
  check(
    @"collateral_locked",
    CollateralDatum { loan_id: id(), phase: Locked { funded: 3 } },
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D8799F03FFFF",
  )
}

test golden_collateral_defaulted() {
  check(
    @"collateral_defaulted",
    CollateralDatum {
      loan_id: id(),
      phase: Defaulted { live: 2, defaulted_at: 1_710_000_000_000 },
    },
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D87A9F021B0000018E23F14C00FFFF",
  )
}

test golden_collateral_released() {
  check(
    @"collateral_released",
    CollateralDatum { loan_id: id(), phase: Released },
    @"D8799F581C11111111111111111111111111111111111111111111111111111111D87B80FF",
  )
}

test golden_collateral_actions() {
  let a: Data = CountFunding
  let b: Data = Release
  let c: Data = TriggerDefault
  let d: Data = Recover
  check(@"collateral_actions", [a, b, c, d], @"9FD87980D87A80D87B80D87C80FF")
}

test golden_certificate() {
  check(
    @"certificate",
    GiltCertificateDatum {
      start: 1_700_007_200_000,
      commit: Some(VerificationKey(key(3))),
      cnt_policy: key(10),
      loan_id: id(),
    },
    @"D8799F1B0000018BD0534500D8799FD8799F581C03000000000000000000000000000000000000000000000000000000FFFF581C0A000000000000000000000000000000000000000000000000000000581C11111111111111111111111111111111111111111111111111111111FF",
  )
}

test golden_certificate_no_commit() {
  check(
    @"certificate_no_commit",
    GiltCertificateDatum {
      start: 0,
      commit: None,
      cnt_policy: key(10),
      loan_id: id(),
    },
    @"D8799F00D87A80581C0A000000000000000000000000000000000000000000000000000000581C11111111111111111111111111111111111111111111111111111111FF",
  )
}

test golden_minting_actions() {
  let a: Data = Register
  let b: Data = FundCert
  let c: Data = Advance
  let d: Data = Retire
  let e: Data = RecoverCert
  check(
    @"minting_actions",
    [a, b, c, d, e],
    @"9FD87980D87A80D87B80D87C80D87D80FF",
  )
}

test golden_payout_tag() {
  check(
    @"payout_tag",
    PayoutTag { source: seed() },
    @"D8799FD8799F5820222222222222222222222222222222222222222222222222222222222222222203FFFF",
  )
}

test golden_gilt_action() {
  let a: Data = GiltAction { loan_id: Some(id()), action: #"63aa" }
  let b: Data = GiltAction { loan_id: None, action: #"" }
  check(
    @"gilt_action",
    [a, b],
    @"9FD8799FD8799F581C11111111111111111111111111111111111111111111111111111111FF4263AAFFD8799FD87A8040FFFF",
  )
}
