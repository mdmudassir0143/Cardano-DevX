import { type Data, deserializeDatum, mConStr1, pubKeyAddress, scriptAddress, serializeAddressObj, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  asList,
  type AuctionAction,
  auctionActionToData,
  type AuctionDatum,
  auctionDatumToData,
  type BidAction,
  bidActionToData,
  type BidDatum,
  bidDatumToData,
  type BidMint,
  bidMintToData,
  certificateDatumToData,
  type CollateralAction,
  collateralActionToData,
  type CollateralDatum,
  type DatumInput,
  collateralDatumToData,
  type Credential,
  type GiltAction,
  giltActionToData,
  type GiltCertificateDatum,
  type GiltManifest,
  type GiltMintingAction,
  type GiltParams,
  type GiltVaultAction,
  type GiltVaultDatum,
  manifestToData,
  mintingActionToData,
  parseAuctionAction,
  parseAuctionDatum,
  parseBidAction,
  parseBidDatum,
  parseBidMint,
  parseCertificateDatum,
  parseCollateralAction,
  parseCollateralDatum,
  parseGiltAction,
  parseManifest,
  parseMintingAction,
  parsePayoutTag,
  parseProtocolSettings,
  parseVaultAction,
  parseVaultDatum,
  type PayoutTag,
  payoutTagToData,
  type Phase,
  protocolSettingsToData,
  settingsDatumFor,
  type Terms,
  vaultActionToData,
  vaultDatumToData,
} from "./datum.js";

// Pasted from the traces of on-chain/lib/gilt/datum.test.ak (cbor.serialise).
const GOLDEN = {
  protocol_settings:
    "d8799fd8799f1819d8799fd8799f581cc8000000000000000000000000000000000000000000000000000000ffd87a80ff1903e818191901901a0036ee801a0036ee801a0036ee801a05265c001a240c8400d87a80d8799fd87a9f581c05000000000000000000000000000000000000000000000000000000ffffd87980ffff",
  manifest:
    "d8799f581ca1000000000000000000000000000000000000000000000000000000581cb1000000000000000000000000000000000000000000000000000000581ce1000000000000000000000000000000000000000000000000000000581ce2000000000000000000000000000000000000000000000000000000581ce3000000000000000000000000000000000000000000000000000000581ce4000000000000000000000000000000000000000000000000000000581ce5000000000000000000000000000000000000000000000000000000581cc1000000000000000000000000000000000000000000000000000000581cd1000000000000000000000000000000000000000000000000000000581ce6000000000000000000000000000000000000000000000000000000581ce7000000000000000000000000000000000000000000000000000000581cbb0000000000000000000000000000000000000000000000000000004873657474696e6773ff",
  auction_bidding:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d8799fd87a9f581c01000000000000000000000000000000000000000000000000000000ffd8799fd87a9f581c07000000000000000000000000000000000000000000000000000000ffd8799fd8799fd8799f581c08000000000000000000000000000000000000000000000000000000ffffffff1a05f5e10004021907d018191a9ca41900031a05265c001a0036ee801b0000018bcfe568001b0000018bd01c56809f581cc0ffee0000000000000000000000000000000000000000000000000043676f76191388ffd8799f9f581c09000000000000000000000000000000000000000000000000000000436b7963ffff1819d8799fd8799f581cc8000000000000000000000000000000000000000000000000000000ffd87a80ff1903e81a240c8400ffd87980ff",
  auction_revealing:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d8799fd87a9f581c01000000000000000000000000000000000000000000000000000000ffd8799fd87a9f581c07000000000000000000000000000000000000000000000000000000ffd8799fd8799fd8799f581c08000000000000000000000000000000000000000000000000000000ffffffff1a05f5e10004021907d018191a9ca41900031a05265c001a0036ee801b0000018bcfe568001b0000018bd01c56809f581cc0ffee0000000000000000000000000000000000000000000000000043676f76191388ffd8799f9f581c09000000000000000000000000000000000000000000000000000000436b7963ffff1819d8799fd8799f581cc8000000000000000000000000000000000000000000000000000000ffd87a80ff1903e81a240c8400ffd87a9fa2186402189601ffff",
  auction_settled:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d8799fd87a9f581c01000000000000000000000000000000000000000000000000000000ffd8799fd87a9f581c07000000000000000000000000000000000000000000000000000000ffd8799fd8799fd8799f581c08000000000000000000000000000000000000000000000000000000ffffffff1a05f5e10004021907d018191a9ca41900031a05265c001a0036ee801b0000018bcfe568001b0000018bd01c56809f581cc0ffee0000000000000000000000000000000000000000000000000043676f76191388ffd8799f9f581c09000000000000000000000000000000000000000000000000000000436b7963ffff1819d8799fd8799f581cc8000000000000000000000000000000000000000000000000000000ffd87a80ff1903e81a240c8400ffd87d9f189603011a001312d01b0000018bd0534500ffff",
  auction_actions:
    "9fd8799fd8799f5820222222222222222222222222222222222222222222222222222222222222222203ffffd87a80d87b80d87c80ff",
  bid_sealed:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d8799f581c03000000000000000000000000000000000000000000000000000000ffd8799fd87a9f581c07000000000000000000000000000000000000000000000000000000ffd8799fd8799fd8799f581c08000000000000000000000000000000000000000000000000000000ffffffffd8799f58203333333333333333333333333333333333333333333333333333333333333333ffff",
  bid_revealed:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d87a9f581c04000000000000000000000000000000000000000000000000000000ffd8799fd8799f581c04000000000000000000000000000000000000000000000000000000ffd87a80ffd87a9f189602ffff",
  bid_actions:
    "9fd8799f189658204444444444444444444444444444444444444444444444444444444444444444ffd87a80d87b80d87c80d87980d87a80ff",
  vault:
    "d8799f581c111111111111111111111111111111111111111111111111111111111a00b71b00ff",
  vault_actions:
    "9fd87980d87a9f9fd8799fd8799fd87a9f581c07000000000000000000000000000000000000000000000000000000ffd8799fd8799fd8799f581c08000000000000000000000000000000000000000000000000000000ffffffff1a0608f3d0ffd8799fd8799fd8799f581c06000000000000000000000000000000000000000000000000000000ffd87a80ff01ffffffd87b80ff",
  collateral_locked:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d8799f03ffff",
  collateral_defaulted:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d87a9f021b0000018e23f14c00ffff",
  collateral_released:
    "d8799f581c11111111111111111111111111111111111111111111111111111111d87b80ff",
  collateral_actions:
    "9fd87980d87a80d87b80d87c80ff",
  certificate:
    "d8799f1b0000018bd0534500d8799fd8799f581c03000000000000000000000000000000000000000000000000000000ffff581c0a000000000000000000000000000000000000000000000000000000581c11111111111111111111111111111111111111111111111111111111ff",
  certificate_no_commit:
    "d8799f00d87a80581c0a000000000000000000000000000000000000000000000000000000581c11111111111111111111111111111111111111111111111111111111ff",
  minting_actions:
    "9fd87980d87a80d87b80d87c80d87d80ff",
  payout_tag:
    "d8799fd8799f5820222222222222222222222222222222222222222222222222222222222222222203ffff",
  gilt_action:
    "9fd8799fd8799f581c11111111111111111111111111111111111111111111111111111111ff4263aaffd8799fd87a8040ffff",
} as const;

const key = (n: number) => n.toString(16).padStart(2, "0") + "00".repeat(27);
const vkey = (n: number): Credential => ({ kind: "key", hash: key(n) });
const skey = (n: number): Credential => ({ kind: "script", hash: key(n) });
const hex = (s: string) => Buffer.from(s, "utf8").toString("hex");
/** fixtures.addr(n): enterprise key address. */
const addr = (n: number) => serializeAddressObj(pubKeyAddress(key(n)), 0);
/** Script(key 7) payment, Inline(VerificationKey(key 8)) stake. */
const staked = serializeAddressObj(scriptAddress(key(7), key(8), false), 0);
const id = "11".repeat(28);
const seed = { txHash: "22".repeat(32), outputIndex: 3 };

const params: GiltParams = {
  feeBps: 25,
  feeAddress: addr(200),
  penaltyBps: 1000,
  tickBps: 25,
  maxTicks: 400,
  minCommitMs: 3_600_000,
  minRevealMs: 3_600_000,
  minFundingMs: 3_600_000,
  minGraceMs: 86_400_000,
  sweepDelayMs: 604_800_000,
  paused: true,
  attestor: skey(5),
  requireAttestation: false,
};

const manifest: GiltManifest = {
  auction: "a1" + "00".repeat(27),
  bid: "b1" + "00".repeat(27),
  issuance: "e1" + "00".repeat(27),
  cipPolicy: "e2" + "00".repeat(27),
  transfer: "e3" + "00".repeat(27),
  thirdParty: "e4" + "00".repeat(27),
  couponPolicy: "e5" + "00".repeat(27),
  vault: "c1" + "00".repeat(27),
  collateral: "d1" + "00".repeat(27),
  registryNodeCs: "e6" + "00".repeat(27),
  plb: "e7" + "00".repeat(27),
  settingsPolicy: "bb" + "00".repeat(27),
  settingsName: hex("settings"),
};

const terms: Terms = {
  borrower: skey(1),
  payout: staked,
  lot: 100_000_000n,
  targetLots: 4,
  minFillLots: 2,
  maxRateBps: 2000,
  tickBps: 25,
  intervalMs: 2_628_000_000,
  periods: 3,
  graceMs: 86_400_000,
  fundingWindowMs: 3_600_000,
  commitDeadline: 1_700_000_000_000,
  revealDeadline: 1_700_003_600_000,
  collateral: { policy: "c0ffee" + "00".repeat(25), name: hex("gov"), quantity: 5000n },
  attestation: { policy: key(9), name: hex("kyc") },
  feeBps: 25,
  feeAddress: addr(200),
  penaltyBps: 1000,
  sweepDelayMs: 604_800_000,
};

const auction = (phase: Phase): AuctionDatum => ({ loanId: id, terms, phase });

type Case<T> = {
  name: keyof typeof GOLDEN;
  value: T;
  toData: (v: T) => Data;
  parse: (d: DatumInput) => T;
};

function c<T>(name: keyof typeof GOLDEN, value: T, toData: (v: T) => Data, parse: (d: DatumInput) => T): Case<unknown> {
  return { name, value, toData, parse } as Case<unknown>;
}

/** A list of redeemers, as the golden tests serialise them. */
function many<T>(toData: (v: T) => Data, parse: (d: DatumInput) => T) {
  return {
    toData: (vs: T[]) => vs.map(toData) as Data,
    parse: (d: DatumInput) => asList(d).map(parse),
  };
}

const cases: Case<unknown>[] = [
  c("protocol_settings", params, protocolSettingsToData, parseProtocolSettings),
  c("manifest", manifest, manifestToData, parseManifest),
  c("auction_bidding", auction({ kind: "Bidding" }), auctionDatumToData, (d) => parseAuctionDatum(d)),
  c(
    "auction_revealing",
    auction({ kind: "Revealing", histogram: [[100, 2], [150, 1]] }),
    auctionDatumToData,
    (d) => parseAuctionDatum(d),
  ),
  c(
    "auction_settled",
    auction({
      kind: "Settled",
      rateBps: 150,
      accepted: 3,
      takeAtRate: 1,
      coupon: 1_250_000n,
      loanStart: 1_700_007_200_000,
    }),
    auctionDatumToData,
    (d) => parseAuctionDatum(d),
  ),
  c(
    "auction_actions",
    [{ kind: "CreateAuction", seed }, { kind: "CancelAuction" }, { kind: "RecordReveal" }, { kind: "Close" }] as AuctionAction[],
    many(auctionActionToData, parseAuctionAction).toData,
    many(auctionActionToData, parseAuctionAction).parse,
  ),
  c(
    "bid_sealed",
    { loanId: id, owner: vkey(3), refund: staked, state: { kind: "Sealed", commitment: "33".repeat(32) } } as BidDatum,
    bidDatumToData,
    (d) => parseBidDatum(d),
  ),
  c(
    "bid_revealed",
    { loanId: id, owner: skey(4), refund: addr(4), state: { kind: "Revealed", rateBps: 150, seq: 2 } } as BidDatum,
    bidDatumToData,
    (d) => parseBidDatum(d),
  ),
  c(
    "bid_actions",
    [
      { kind: "Reveal", rateBps: 150, salt: "44".repeat(32) },
      { kind: "Fund" },
      { kind: "Refund" },
      { kind: "SettleUnrevealed" },
      { kind: "MintBid" },
      { kind: "BurnBid" },
    ] as (BidAction | { kind: BidMint })[],
    (vs) =>
      vs.map((v) => (v.kind === "MintBid" || v.kind === "BurnBid" ? bidMintToData(v.kind) : bidActionToData(v as BidAction))) as Data,
    (d) => {
      const xs = asList(d);
      return [
        ...xs.slice(0, 4).map(parseBidAction),
        ...xs.slice(4).map((x) => ({ kind: parseBidMint(x) })),
      ];
    },
  ),
  c("vault", { loanId: id, paid: 12_000_000n } as GiltVaultDatum, vaultDatumToData, (d) => parseVaultDatum(d)),
  c(
    "vault_actions",
    [
      { kind: "Repay" },
      {
        kind: "Redeem",
        payouts: [
          { address: staked, amount: 101_250_000n },
          { address: addr(6), amount: 1n },
        ],
      },
      { kind: "SweepLeftover" },
    ] as GiltVaultAction[],
    many(vaultActionToData, (d) => parseVaultAction(d)).toData,
    many(vaultActionToData, (d) => parseVaultAction(d)).parse,
  ),
  c(
    "collateral_locked",
    { loanId: id, phase: { kind: "Locked", funded: 3 } } as CollateralDatum,
    collateralDatumToData,
    parseCollateralDatum,
  ),
  c(
    "collateral_defaulted",
    { loanId: id, phase: { kind: "Defaulted", live: 2, defaultedAt: 1_710_000_000_000 } } as CollateralDatum,
    collateralDatumToData,
    parseCollateralDatum,
  ),
  c(
    "collateral_released",
    { loanId: id, phase: { kind: "Released" } } as CollateralDatum,
    collateralDatumToData,
    parseCollateralDatum,
  ),
  c(
    "collateral_actions",
    ["CountFunding", "Release", "TriggerDefault", "Recover"] as CollateralAction[],
    many(collateralActionToData, parseCollateralAction).toData,
    many(collateralActionToData, parseCollateralAction).parse,
  ),
  c(
    "certificate",
    { start: 1_700_007_200_000, commit: vkey(3), cntPolicy: key(10), loanId: id } as GiltCertificateDatum,
    certificateDatumToData,
    parseCertificateDatum,
  ),
  c(
    "certificate_no_commit",
    { start: 0, commit: null, cntPolicy: key(10), loanId: id } as GiltCertificateDatum,
    certificateDatumToData,
    parseCertificateDatum,
  ),
  c(
    "minting_actions",
    ["Register", "FundCert", "Advance", "Retire", "RecoverCert"] as GiltMintingAction[],
    many(mintingActionToData, parseMintingAction).toData,
    many(mintingActionToData, parseMintingAction).parse,
  ),
  c("payout_tag", { source: seed } as PayoutTag, payoutTagToData, parsePayoutTag),
  c(
    "gilt_action",
    [
      { loanId: id, action: "63aa" },
      { loanId: null, action: "" },
    ] as GiltAction[],
    many(giltActionToData, parseGiltAction).toData,
    many(giltActionToData, parseGiltAction).parse,
  ),
];

describe("datum codecs match Aiken cbor.serialise byte-for-byte", () => {
  for (const k of cases) {
    it(`${k.name}: encodes to the on-chain bytes`, () => {
      expect(serializeData(k.toData(k.value))).toBe(GOLDEN[k.name]);
    });
    it(`${k.name}: parses the on-chain bytes back`, () => {
      expect(k.parse(deserializeDatum(GOLDEN[k.name]))).toEqual(k.value);
      // also from raw hex
      expect(k.parse(GOLDEN[k.name])).toEqual(k.value);
    });
  }

  it("every golden fixture has a case", () => {
    expect(new Set(cases.map((k) => k.name))).toEqual(new Set(Object.keys(GOLDEN)));
  });

  it("parsers reject a wrong constructor", () => {
    expect(() => parsePayoutTag(serializeData(mConStr1([])))).toThrow();
    expect(() => parseCollateralDatum(GOLDEN.vault)).toThrow();
  });

  it("settings datum wraps ProtocolSettings as `current`", () => {
    const d = settingsDatumFor(params);
    expect(serializeData(d).startsWith("d8799f" + GOLDEN.protocol_settings)).toBe(true);
  });
});
