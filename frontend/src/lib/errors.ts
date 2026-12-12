// Plain-language reasons for failed transactions: say what happened and how to fix it.

const RULES: [RegExp, string][] = [
  [/declin|reject|cancel|refus|user abort/i, "You declined the signature. Nothing was sent. Try again when you are ready to sign."],
  [/insufficient|not enough|balance|utxo.*(empty|no)/i, "Your wallet does not hold enough ADA for this transaction and its fee. Add funds, then try again."],
  [/429|rate limit|too many/i, "The data provider is rate limiting requests. Wait a minute, then try again."],
  [/403|forbidden|project.*(id|token)/i, "The data provider refused the request. Check the project id in your configuration."],
  [/network|fetch failed|failed to fetch|timeout|timed out/i, "The connection dropped before the transaction was confirmed. Check your connection and try again."],
  [/deadline|too late|expired|validity/i, "This step is past its deadline, so the chain would reject it. Reload to see the current phase."],
  [/not found/i, "Part of this loan could not be found on chain. Reload and try again."],
];

/** Maps a thrown error to one sentence of plain language; unknown errors keep their text. */
export function plainReason(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  for (const [re, text] of RULES) if (re.test(msg)) return text;
  const detail = msg.trim().replace(/[.!\s]+$/, "");
  return detail ? `The transaction was not submitted: ${detail}. Check the details and try again.` : "The transaction was not submitted. Check the details and try again.";
}
