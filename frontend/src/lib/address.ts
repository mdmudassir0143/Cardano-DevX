// Shelley address inspection without Mesh, so the borrow form can check a payout
// the moment it is typed. Only the header byte is read.

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i]!;
  }
  return chk >>> 0;
}

const expand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

export function bech32Encode(hrp: string, bytes: number[]): string {
  const data: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      data.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) data.push((acc << (5 - bits)) & 31);
  const mod = polymod([...expand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const check = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...check].map((d) => CHARSET[d]).join("")}`;
}

/** The bytes of a bech32 address, or null if the checksum or characters are wrong. */
export function bech32Decode(address: string): { hrp: string; bytes: number[] } | null {
  const s = address.trim().toLowerCase();
  const sep = s.lastIndexOf("1");
  if (sep < 1 || s.length - sep < 7) return null;
  const hrp = s.slice(0, sep);
  const data: number[] = [];
  for (const c of s.slice(sep + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return null;
    data.push(v);
  }
  if (polymod([...expand(hrp), ...data]) !== 1) return null;
  const words = data.slice(0, -6);
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const w of words) {
    acc = (acc << 5) | w;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 255);
    }
  }
  return { hrp, bytes };
}

export interface AddressInfo {
  /** The 28-byte payment credential, hex. */
  paymentHash: string;
  paymentIsScript: boolean;
  network: 0 | 1;
}

/** Payment credential of a Shelley address (types 0 to 7), or null if it is not one. */
export function inspectAddress(address: string): AddressInfo | null {
  const d = bech32Decode(address);
  if (!d || d.bytes.length < 29) return null;
  const header = d.bytes[0]!;
  const type = header >> 4;
  if (type > 7) return null;
  return {
    paymentHash: d.bytes
      .slice(1, 29)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
    paymentIsScript: (type & 1) === 1,
    network: (header & 15) === 0 ? 0 : 1,
  };
}

/** The 28-byte key hash of a stake (reward) address, in bech32 or raw hex, or null when it is not a stake address with a key credential. */
export function stakeKeyHash(address: string): { hash: string; network: 0 | 1 } | null {
  // CIP-30 wallets return reward addresses as raw hex; people paste bech32.
  const hex = address.trim();
  const d = /^[0-9a-fA-F]{58}$/.test(hex) ? { bytes: hex.match(/../g)!.map((h) => parseInt(h, 16)) } : bech32Decode(address);
  if (!d || d.bytes.length !== 29) return null;
  const header = d.bytes[0]!;
  if (header >> 4 !== 0xe) return null;
  return {
    hash: d.bytes
      .slice(1)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
    network: (header & 15) === 0 ? 0 : 1,
  };
}

/** The payment key hash and bech32 form of a CIP-30 hex address (`getChangeAddress`), or null. */
export function walletAddress(hex: string): { paymentHash: string; paymentIsScript: boolean; bech32: string; network: 0 | 1 } | null {
  if (!/^[0-9a-fA-F]{58,114}$/.test(hex.trim())) return null;
  const bytes = hex.trim().match(/../g)!.map((h) => parseInt(h, 16));
  const header = bytes[0]!;
  if (header >> 4 > 7) return null;
  const network = (header & 15) === 0 ? 0 : 1;
  return {
    paymentHash: bytes.slice(1, 29).map((b) => b.toString(16).padStart(2, "0")).join(""),
    paymentIsScript: ((header >> 4) & 1) === 1,
    bech32: bech32Encode(network === 0 ? "addr_test" : "addr", bytes),
    network,
  };
}
