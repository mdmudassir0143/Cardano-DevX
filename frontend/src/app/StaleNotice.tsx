import { plainReason } from "../lib/errors";

/** Shown when a poll fails: the last good data stays on screen and this says how old it is. */
export function StaleNotice({ error, staleSeconds, hasData }: { error?: Error; staleSeconds: number; hasData: boolean }) {
  if (!error) return null;
  return (
    <p role="status" className="print-edge mt-3 rounded-paper px-3 py-2 text-caption text-guilloche-light">
      {hasData ? `Data is ${staleSeconds} s old. ` : "Gilt could not load this yet. "}
      {/429|403/.test(error.message) ? plainReason(error) : "Retrying."}
    </p>
  );
}
