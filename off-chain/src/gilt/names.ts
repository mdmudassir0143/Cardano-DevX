// Asset names, mirroring on-chain/lib/gilt/math.ak. All values are hex.

/** Auction NFT: `#"61" ++ loan_id` (under the auction policy). */
export const auctionName = (loanId: string): string => "61" + loanId;
/** Vault NFT: `#"76" ++ loan_id` (under the auction policy). */
export const vaultName = (loanId: string): string => "76" + loanId;
/** Collateral NFT: `#"63" ++ loan_id` (under the auction policy). */
export const collateralName = (loanId: string): string => "63" + loanId;
/** Bid token: policy = bid script hash, name = `loan_id`. */
export const bidName = (loanId: string): string => loanId;
/** The one-shot manifest NFT name (any name is accepted on-chain). */
export const MANIFEST_NAME = "6d616e6966657374"; // "manifest"

const utf8Hex = (s: string) =>
  Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");

/** Coupon asset name: `take(loan_id, 16) ++ decimal_ascii(amount)`. */
export function couponName(loanId: string, amount: bigint): string {
  return loanId.slice(0, 32) + utf8Hex(amount.toString());
}

/**
 * Inverse of `couponName`: the amount only for this loan's canonical positive
 * decimal encoding (no sign, no leading zeros), else null.
 */
export function decodeCoupon(loanId: string, name: string): bigint | null {
  const prefix = loanId.slice(0, 32).toLowerCase();
  const n = name.toLowerCase();
  if (!n.startsWith(prefix) || n.length === prefix.length) return null;
  const hexDigits = n.slice(prefix.length);
  if (hexDigits.length % 2 !== 0) return null;
  let digits = "";
  for (let i = 0; i < hexDigits.length; i += 2) {
    const c = parseInt(hexDigits.slice(i, i + 2), 16);
    if (c < 0x30 || c > 0x39) return null;
    digits += String.fromCharCode(c);
  }
  const amount = BigInt(digits);
  return amount > 0n && couponName(loanId, amount).toLowerCase() === n ? amount : null;
}
