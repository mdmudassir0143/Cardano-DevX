import { describe, expect, it } from "vitest";

import { deriveSalt, saltMessage } from "./salt.js";

// A fake CIP-30 signer: the "signature" is a deterministic function of the
// wallet seed and the message, like an Ed25519 signature is.
function fakeSigner(wallet: string) {
  const calls: string[] = [];
  const signData = async (hexMsg: string) => {
    calls.push(hexMsg);
    return { signature: "845846a201276761646472657373" + wallet + hexMsg };
  };
  return { signData, calls };
}

const loanId = "99fa4b2587a87aafaadd6f73640ef0bf31264ee4ef1c2360cb873f55";

describe("deriveSalt", () => {
  it("salt_is_deterministic_for_same_wallet_loan_nonce", async () => {
    const a = fakeSigner("aa");
    const s1 = await deriveSalt(a.signData, loanId, 0);
    const s2 = await deriveSalt(a.signData, loanId, 0);
    expect(s1).toBe(s2);
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
    expect(await deriveSalt(a.signData, loanId, 1)).not.toBe(s1);
    expect(await deriveSalt(fakeSigner("bb").signData, loanId, 0)).not.toBe(s1);
    expect(await deriveSalt(a.signData, "00".repeat(28), 0)).not.toBe(s1);
  });

  it("signs utf8('gilt-bid:') ++ loan_id ++ u32be(nonce)", async () => {
    const a = fakeSigner("aa");
    await deriveSalt(a.signData, loanId, 258);
    const expected = Buffer.from("gilt-bid:").toString("hex") + loanId + "00000102";
    expect(a.calls).toEqual([expected]);
    expect(saltMessage(loanId, 258)).toBe(expected);
  });

  it("rejects a nonce outside u32", async () => {
    const a = fakeSigner("aa");
    await expect(deriveSalt(a.signData, loanId, -1)).rejects.toThrow();
    await expect(deriveSalt(a.signData, loanId, 2 ** 32)).rejects.toThrow();
  });
});
