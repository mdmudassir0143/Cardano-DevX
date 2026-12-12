import { useId, useState } from "react";
import { formatAda } from "../../lib/format";
import type { LoanCtx } from "./ctx";
import { parseAda, repayGate } from "./model";

export function RepayTab({ ctx }: { ctx: LoanCtx }) {
  const { m, session } = ctx;
  const id = useId();
  const [text, setText] = useState("");
  const gate = repayGate(m);
  const amount = parseAda(text);
  const cap = gate.ok ? gate.cap : 0n;
  const error = text.trim() === "" ? undefined : amount === null ? "Enter an amount in ADA, such as 5,000 or 12.5." : gate.ok && amount > cap ? `That is more than is due. Pay ${formatAda(cap)} or less.` : undefined;
  const blocked = !gate.ok ? gate.reason : ctx.gateReason;
  const can = gate.ok && !ctx.gateReason && session && amount !== null && !error;
  return (
    <div className="flex flex-col gap-4">
      <dl className="font-condensed num grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-body">
        <dt className="text-guilloche-light">Total due on {m.funded} funded {m.funded === 1 ? "lot" : "lots"}</dt>
        <dd className="text-right">{formatAda(m.totalDue)}</dd>
        <dt className="text-guilloche-light">Paid so far</dt>
        <dd className="text-right">{formatAda(m.paid)}</dd>
        <dt className="font-medium">Most you can repay</dt>
        <dd className="text-right font-medium" data-testid="repay-cap">{formatAda(cap)}</dd>
      </dl>
      {!gate.ok ? (
        <p className="max-w-prose text-body" data-testid="repay-reason">
          {gate.reason}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor={id} className="text-caption text-guilloche-light">
                Amount to repay, in ADA
              </label>
              <input
                id={id}
                inputMode="decimal"
                autoComplete="off"
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-invalid={!!error}
                aria-describedby={`${id}-hint`}
                className="num w-56 rounded-control border border-guilloche bg-transparent px-3 py-2 text-body text-paper"
              />
            </div>
            <button type="button" onClick={() => setText(String(Number(cap / 1_000_000n)) + (cap % 1_000_000n ? `.${(cap % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "")}` : ""))} className="rounded-control border border-guilloche px-3 py-2 text-body">
              Pay the full {formatAda(cap)}
            </button>
            <button
              type="button"
              disabled={!can}
              onClick={() => can && ctx.run({ doing: "Repaying", done: "Repayment sent" }, (s) => s.repay(ctx.loanId, amount!))}
              className="rounded-control bg-paper px-4 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light"
            >
              Repay
            </button>
          </div>
          <p id={`${id}-hint`} role={error ? "alert" : undefined} className={`text-caption ${error ? "text-paper" : "text-guilloche-light"}`}>
            {error ?? "Anyone can repay on the borrower's behalf. The vault holds the money for certificate holders to redeem."}
          </p>
          {blocked && <p className="text-caption text-guilloche-light">{blocked}.</p>}
        </>
      )}
    </div>
  );
}
