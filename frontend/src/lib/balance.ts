// A CIP-30 `getBalance` result is a CBOR value: an unsigned int (lovelace only)
// or [coin, multiasset]. Only the lovelace amount is read here.

export function lovelaceFromBalanceCbor(hex: string): bigint | null {
  const bytes = hex.match(/../g)?.map((b) => parseInt(b, 16));
  if (!bytes?.length) return null;
  let i = 0;
  if (bytes[0] === 0x82) i = 1; // array of two: coin first
  const head = bytes[i];
  if (head === undefined || head >> 5 !== 0) return null;
  const info = head & 31;
  if (info < 24) return BigInt(info);
  const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
  if (!size || bytes.length < i + 1 + size) return null;
  let v = 0n;
  for (const b of bytes.slice(i + 1, i + 1 + size)) v = (v << 8n) | BigInt(b);
  return v;
}

/** Slot of a POSIX time on preprod (Shelley start: slot 86400 at 2022-06-21T00:00:00Z, 1 s slots). */
export const preprodSlot = (posixMs: number) => 86_400 + Math.floor((posixMs - 1_655_769_600_000) / 1000);
