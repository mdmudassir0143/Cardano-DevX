import { useState } from "react";
import type { LoanEvent, LoanEventKind } from "gilt-off-chain/browser";
import { explorerTxUrl } from "../../lib/env";
import { shortHash } from "../../lib/format";

const LABEL: Record<LoanEventKind, string> = {
  create: "Auction created",
  commit: "Bid committed",
  reveal: "Bid revealed",
  close: "Auction closed",
  cancel: "Auction cancelled",
  fund: "Bid funded",
  refund: "Bid refunded",
  settle: "Unrevealed bid settled",
  repay: "Repayment made",
  claim: "Coupon claimed",
  redeem: "Coupons redeemed",
  graduate: "Certificate graduated",
  default: "Default triggered",
  recover: "Collateral recovered",
  release: "Collateral released",
  sweep: "Leftover swept",
};

const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function Activity({ events }: { events: LoanEvent[] | undefined }) {
  const [all, setAll] = useState(false);
  const sorted = [...(events ?? [])].sort((a, b) => b.time - a.time);
  const list = all ? sorted : sorted.slice(0, 6);
  return (
    <section aria-labelledby="activity-title" className="paper-surface on-paper print-edge rounded-paper p-5">
      <h2 id="activity-title" className="text-h3">
        Activity
      </h2>
      {events === undefined ? (
        <p className="mt-3 text-body">Loading activity.</p>
      ) : list.length === 0 ? (
        <p className="mt-3 text-body">Nothing has happened on this auction yet.</p>
      ) : (
        <ul className="font-condensed mt-3 divide-y divide-guilloche/40">
          {list.map((e) => (
            <li key={`${e.txHash}-${e.kind}-${e.time}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5 text-body">
              <span>{LABEL[e.kind]}</span>
              <span className="num text-caption text-guilloche-text">
                {stamp(e.time)}{" "}
                <a className="underline underline-offset-2" href={explorerTxUrl(e.txHash)} target="_blank" rel="noreferrer">
                  {shortHash(e.txHash)}
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
      {sorted.length > 6 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 rounded-control text-caption underline underline-offset-2">
          {all ? "Show the latest 6" : `Show all ${sorted.length} events`}
        </button>
      )}
    </section>
  );
}
