import type { AuctionDatum } from "gilt-off-chain/browser";
import type { Stage } from "./stage";

export function BorrowerActions({
  datum,
  stage,
  chainReady,
  funded,
  gateReason,
  onCancel,
  onClose,
}: {
  datum: AuctionDatum;
  stage: Stage;
  chainReady: boolean;
  funded?: number;
  gateReason?: string;
  onCancel: () => void;
  onClose: () => void;
}) {
  const t = datum.terms;
  const canCancel = stage === "bidding";
  const canClose = (stage === "clearing" || stage === "reveal") && datum.phase.kind !== "Settled";
  const closeReady = stage === "clearing";
  const accepted = datum.phase.kind === "Settled" ? datum.phase.accepted : 0;
  return (
    <section aria-labelledby="borrower-title" className="border-t-2 border-paper pt-4 text-paper">
      <h2 id="borrower-title" className="text-h3">
        Borrower actions
      </h2>
      <p className="mt-2 text-caption text-guilloche-light">You created this auction.</p>
      <div className="mt-3 flex flex-col gap-2">
        {(canCancel || stage === "reveal" || stage === "clearing") && (
          <>
            {canCancel && (
              <button type="button" disabled={!chainReady || !!gateReason} onClick={onCancel} className="rounded-control border border-paper px-3 py-2 text-body text-paper disabled:border-guilloche disabled:text-guilloche-light">
                Cancel auction
              </button>
            )}
            {canClose && (
              <button type="button" disabled={!chainReady || !closeReady || !!gateReason} onClick={onClose} className="rounded-control bg-paper px-3 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light">
                Close auction
              </button>
            )}
            <p className="text-caption text-guilloche-light">
              {canCancel
                ? `You can cancel until commits close. Every bidder is then refunded in full.`
                : closeReady
                  ? "Reveal has ended. Close the auction to set the clearing rate."
                  : "Close opens when the reveal window ends."}
            </p>
          </>
        )}
        {stage === "funding" && (
          <p className="num text-body">
            {funded ?? 0} of {accepted} winning {accepted === 1 ? "lot" : "lots"} funded. Funding closes at {new Date(datum.phase.kind === "Settled" ? datum.phase.loanStart : t.revealDeadline).toISOString().slice(0, 16).replace("T", " ")} UTC.
          </p>
        )}
        {(stage === "failed" || stage === "cancelled") && <p className="text-body">This auction is over. No borrower action is left.</p>}
        {gateReason && <p className="border-l-2 border-paper pl-2 text-caption">{gateReason}</p>}
      </div>
    </section>
  );
}
