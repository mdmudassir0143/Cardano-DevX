import { shortHash } from "../../lib/format";
import { formatAda } from "../../lib/format";
import type { LoanCtx } from "./ctx";
import { couponSteps } from "./model";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const STATE_TEXT = { claimed: "Claimed", claimable: "Ready to claim", waiting: "Not due yet", frozen: "Frozen by the default" } as const;

const primary = "rounded-control bg-paper px-3 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light";

export function CouponsTab({ ctx }: { ctx: LoanCtx }) {
  const { m, session } = ctx;
  const canAct = !ctx.gateReason && !!session;
  const fullyRepaid = m.paid >= m.totalDue;
  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-prose text-body text-guilloche-light">
        Each certificate earns {formatAda(m.coupon)} per coupon. Claiming mints a coupon into your wallet once its date has passed; redeeming trades coupons for ADA from the loan's vault.
      </p>
      {ctx.certs.length === 0 ? (
        <p className="text-body" data-testid="no-certs">{ctx.gateReason ? `${ctx.gateReason} to see your certificates and claim coupons.` : "You hold no certificates of this loan, so there are no coupons for you to claim."}</p>
      ) : (
        <ul className="flex flex-col gap-6">
          {ctx.certs.map((c) => {
            const steps = couponSteps(m, c.step, ctx.now);
            const next = steps.find((s) => s.state === "claimable");
            const done = c.step >= m.periods;
            return (
              <li key={`${c.ref.txHash}#${c.ref.outputIndex}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h3 className="font-condensed text-lead">Certificate {shortHash(c.ref.txHash)}</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" disabled={!canAct || !next} onClick={() => ctx.run({ doing: "Claiming a coupon", done: "Coupon claimed" }, (s) => s.claim(c.ref))} className={primary}>
                      Claim coupon {next ? next.step : ""}
                    </button>
                    {done && (
                      <button type="button" disabled={!canAct || !fullyRepaid || m.collateralPhase === "Defaulted"} onClick={() => ctx.run({ doing: "Graduating the certificate", done: "Certificate graduated" }, (s) => s.graduate(c.ref))} className={primary}>
                        Graduate
                      </button>
                    )}
                  </div>
                </div>
                <table className="font-condensed num mt-2 w-full max-w-xl text-body">
                  <caption className="sr-only">Coupon steps for certificate {shortHash(c.ref.txHash)}</caption>
                  <thead>
                    <tr className="text-left text-guilloche-light">
                      <th scope="col" className="font-normal">Coupon</th>
                      <th scope="col" className="font-normal">Date</th>
                      <th scope="col" className="font-normal">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {steps.map((s) => (
                      <tr key={s.step} className="border-t border-guilloche/40">
                        <td className="py-1">{s.step}</td>
                        <td>{dateFmt.format(new Date(s.dueAt))}</td>
                        <td className={s.state === "claimable" ? "font-medium" : "text-guilloche-light"}>{STATE_TEXT[s.state]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {done && !fullyRepaid && m.collateralPhase !== "Defaulted" && <p className="mt-2 text-caption text-guilloche-light">Every coupon is claimed. The certificate graduates once the loan is fully repaid.</p>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="border-t border-guilloche/50 pt-4">
        <h3 className="text-lead">Redeem coupons</h3>
        <p className="mt-1 text-body" data-testid="coupon-qty">
          {ctx.couponQty > 0n ? `Your wallet holds ${ctx.couponQty} ${ctx.couponQty === 1n ? "coupon" : "coupons"} of this loan.` : "Your wallet holds no coupons of this loan."}
        </p>
        <button type="button" disabled={!canAct || ctx.couponQty === 0n} onClick={() => ctx.run({ doing: "Redeeming coupons", done: "Coupons redeemed" }, (s) => s.redeem(ctx.loanId))} className={`mt-3 ${primary}`}>
          Redeem coupons
        </button>
        {ctx.gateReason && <p className="mt-2 text-caption text-guilloche-light">{ctx.gateReason}.</p>}
      </div>
    </div>
  );
}
