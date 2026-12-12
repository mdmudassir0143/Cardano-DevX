import { formatAda, shortHash } from "../../lib/format";
import { ConfirmHold } from "./ConfirmHold";
import type { LoanCtx } from "./ctx";
import { collateralHeld, collateralLabel, formatQty, recoverShare, releaseGate, triggerGate } from "./model";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Reason({ children }: { children: string }) {
  return <p className="mt-2 max-w-prose text-caption text-guilloche-light">{children}</p>;
}

export function CollateralTab({ ctx, holdMs }: { ctx: LoanCtx; holdMs?: number }) {
  const { m, loan, session } = ctx;
  const t = loan.auction.datum.terms.collateral;
  const unit = collateralLabel(t.name, t.policy);
  const held = collateralHeld(loan);
  const release = releaseGate(m, ctx.isBorrower);
  const trigger = triggerGate(m, ctx.now);
  const each = recoverShare(held, m.live);
  const canAct = !ctx.gateReason && !!session;
  return (
    <div className="grid gap-x-12 gap-y-8 lg:grid-cols-3">
      <section aria-labelledby="release-title">
        <h3 id="release-title" className="text-lead">
          Release collateral
        </h3>
        <p className="mt-1 max-w-prose text-body text-guilloche-light">The borrower takes the collateral back once every coupon and the principal are paid.</p>
        <div className="mt-3">
          <ConfirmHold label="Hold to release" holdingLabel="Keep holding to release" doneLabel="Release sent" tone="ink" holdMs={holdMs} disabled={!release.ok || !canAct} onConfirm={() => ctx.run({ doing: "Releasing the collateral", done: "Collateral released" }, (s) => s.release(ctx.loanId))} />
        </div>
        {!release.ok ? <Reason>{release.reason}</Reason> : ctx.gateReason ? <Reason>{`${ctx.gateReason}.`}</Reason> : null}
      </section>

      <section aria-labelledby="default-title">
        <h3 id="default-title" className="text-lead">
          Trigger default
        </h3>
        <p className="mt-1 max-w-prose text-body text-guilloche-light">Anyone can trigger a default once a payment is overdue past its grace period. It cannot be undone, and it freezes later coupons.</p>
        <div className="mt-3">
          <ConfirmHold label="Hold to trigger default" holdingLabel="Keep holding to trigger" doneLabel="Default triggered" tone="oxblood" holdMs={holdMs} disabled={!trigger.ok || !canAct} onConfirm={() => ctx.run({ doing: "Triggering the default", done: "Default triggered" }, (s) => s.triggerDefault(ctx.loanId))} />
        </div>
        {!trigger.ok ? <Reason>{trigger.reason}</Reason> : ctx.gateReason ? <Reason>{`${ctx.gateReason}.`}</Reason> : null}
        {m.graceEnds !== null && m.collateralPhase === "Locked" && !trigger.ok && m.status === "late" && <Reason>{`The grace period for the earliest unpaid step ends ${dateFmt.format(new Date(m.graceEnds))}.`}</Reason>}
      </section>

      <section aria-labelledby="recover-title">
        <h3 id="recover-title" className="text-lead">
          Recover collateral
        </h3>
        {m.collateralPhase !== "Defaulted" ? (
          <p className="mt-1 max-w-prose text-body text-guilloche-light">After a default, each certificate holder recovers an equal share of the collateral and burns the certificate. This loan has not defaulted.</p>
        ) : (
          <>
            <p className="mt-1 max-w-prose text-body text-guilloche-light" data-testid="recover-pool">
              {formatQty(held)} {unit} remain for {m.live} live {m.live === 1 ? "certificate" : "certificates"}. Each recovers {formatQty(each)}.
            </p>
            {ctx.certs.length === 0 ? (
              <Reason>You hold no certificates of this loan, so there is nothing for you to recover.</Reason>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {ctx.certs.map((c, i) => (
                  <li key={`${c.ref.txHash}#${c.ref.outputIndex}`} className="print-edge rounded-paper p-3">
                    <p className="font-condensed text-body">Certificate {shortHash(c.ref.txHash)}, coupon {c.step} of {m.periods}</p>
                    <p className="num mt-1 text-body" data-testid={`recover-share-${i}`}>
                      You receive {formatQty(recoverShare(held, Math.max(1, m.live - i)))} {unit}
                    </p>
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => ctx.run({ doing: "Recovering collateral", done: "Collateral recovered" }, (s) => s.recover(c.ref))}
                      className="mt-2 rounded-control bg-paper px-3 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light"
                    >
                      Recover
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {m.defaultedAt !== null && <Reason>{`Default triggered ${dateFmt.format(new Date(m.defaultedAt))}. Collateral is not priced here, so no ADA value is shown; the loan's vault of ${formatAda(m.paid)} pays coupons through the Coupons tab.`}</Reason>}
          </>
        )}
      </section>
    </div>
  );
}
