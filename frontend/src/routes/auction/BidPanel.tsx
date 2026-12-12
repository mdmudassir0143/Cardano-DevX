import { type AuctionDatum, BID_EXTRA_LOVELACE, type BidView, type OutRef, wins } from "gilt-off-chain/browser";
import { deriveSalt } from "gilt-off-chain/browser";
import { useEffect, useMemo, useState } from "react";
import { MorphingDialog, MorphingDialogClose, MorphingDialogContainer, MorphingDialogContent, MorphingDialogDescription, MorphingDialogTitle, MorphingDialogTrigger, useMorphingDialog } from "@/components/ui/morphing-dialog";
import { useTx } from "../../app/TxToasts";
import { plainReason } from "../../lib/errors";
import { formatAda, formatRate, shortHash } from "../../lib/format";
import { useActionGate } from "../../lib/wallet-context";
import { commitmentOf, loadBids, mergeBids, recoverSalts, saveBids, type StoredBid } from "../../lib/salts";
import type { Session } from "./chain";
import { quickRates, RateLadder } from "./RateLadder";
import { SaltBackup } from "./SaltBackup";
import type { Stage } from "./stage";

const bidsWord = (n: number) => `${n} ${n === 1 ? "bid" : "bids"}`;
const sameRef = (a?: OutRef, b?: OutRef) => !!a && !!b && a.txHash === b.txHash && a.outputIndex === b.outputIndex;
const lower = (s: string) => s.toLowerCase();

/** Inside the dialog: derives the salts (the wallet may ask to sign) and shows exactly what will go on chain. */
function CommitSummary({ session, loanId, rate, lots, firstNonce, lotAmount, onConfirm }: { session: Session; loanId: string; rate: number; lots: number; firstNonce: number; lotAmount: string; onConfirm: (made: StoredBid[]) => void }) {
  const { setIsOpen } = useMorphingDialog();
  const [made, setMade] = useState<{ bids: StoredBid[]; commitments: string[] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const bids: StoredBid[] = [];
      for (let i = 0; i < lots; i++) bids.push({ loanId, rateBps: rate, salt: await deriveSalt(session.signData, loanId, firstNonce + i), nonce: firstNonce + i });
      if (!cancelled) setMade({ bids, commitments: bids.map((b) => commitmentOf(b, session.keyHash)) });
    })().catch((e) => !cancelled && setFailure(plainReason(e)));
    return () => {
      cancelled = true;
    };
  }, [session, loanId, rate, lots, firstNonce]);

  return (
    <div className="flex flex-col gap-3">
      <MorphingDialogTitle className="text-h3">{`Commit ${bidsWord(lots)}`}</MorphingDialogTitle>
      <MorphingDialogDescription disableLayoutAnimation className="flex flex-col gap-3">
        <p className="text-body">This is what goes on chain. Each bid locks {lotAmount}: the lot plus {formatAda(BID_EXTRA_LOVELACE)} that comes back with it.</p>
        {failure ? (
          <p role="alert" className="text-body text-oxblood">{failure}</p>
        ) : made ? (
          <ul className="font-condensed flex flex-col gap-2">
            {made.commitments.map((c, i) => (
              <li key={c} className="text-body">
                <span className="text-caption text-guilloche-text">Commitment {i + 1}</span>
                <br />
                <span className="num break-all" data-testid="commitment">
                  {c}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-body text-guilloche-text">Asking your wallet to derive the salts.</p>
        )}
        <p className="rounded-paper border border-guilloche px-3 py-2 text-body font-medium">Your rate stays in this browser until you reveal it.</p>
      </MorphingDialogDescription>
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={() => setIsOpen(false)} className="rounded-control border border-guilloche px-3 py-2 text-body">
          Not now
        </button>
        <button
          type="button"
          disabled={!made}
          onClick={() => {
            if (!made) return;
            setIsOpen(false);
            onConfirm(made.bids);
          }}
          className="rounded-control bg-ink px-3 py-2 text-body text-paper disabled:opacity-50"
        >
          Sign and send
        </button>
      </div>
    </div>
  );
}

export function BidPanel({ datum, stage, bids, session, now }: { datum: AuctionDatum; stage: Stage; bids: BidView[]; session: Session | null; now: number }) {
  const tx = useTx();
  const gate = useActionGate();
  const t = datum.terms;
  const loanId = datum.loanId;
  const chainReady = now > 0;

  const [stored, setStored] = useState<StoredBid[]>(() => loadBids(loanId));
  const persist = (next: StoredBid[]) => {
    saveBids(loanId, next);
    setStored(next);
  };
  const [rate, setRate] = useState(() => quickRates(t.tickBps, t.maxRateBps)[Math.floor(quickRates(t.tickBps, t.maxRateBps).length / 2)] ?? t.tickBps);
  const [lots, setLots] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const mine = useMemo(() => (session ? bids.filter((b) => b.datum.owner.kind === "key" && lower(b.datum.owner.hash) === lower(session.keyHash)) : []), [bids, session]);
  const mineSealed = mine.filter((b) => b.datum.state.kind === "Sealed");
  const allRates = useMemo(() => Array.from({ length: Math.floor(t.maxRateBps / t.tickBps) + 1 }, (_, i) => i * t.tickBps), [t.maxRateBps, t.tickBps]);
  const blocked = !gate.allowed || !session;

  // ---- commit
  const firstNonce = Math.max(mine.length, stored.reduce((m, b) => Math.max(m, b.nonce + 1), 0));

  const confirmCommit = (made: StoredBid[]) => {
    if (!session) return;
    persist(mergeBids(stored, made)); // saved before sending, so the salts survive a closed tab
    void tx({ doing: `Committing ${bidsWord(made.length)}`, done: `${bidsWord(made.length)} committed` }, async ({ signing }) => {
      signing();
      const r = await session.commit(loanId, made.map((b) => ({ rateBps: b.rateBps, salt: b.salt })));
      persist(mergeBids(loadBids(loanId), made.map((b, i) => ({ ...b, ...(r.outRefs[i] ? { outRef: r.outRefs[i] } : {}) }))));
      return { txHash: r.txHash };
    });
  };

  // ---- reveal
  const resolve = (list: StoredBid[], bid: BidView): StoredBid | undefined => {
    const c = bid.datum.state.kind === "Sealed" ? lower(bid.datum.state.commitment) : "";
    return list.find((s) => sameRef(s.outRef, bid.ref)) ?? list.find((s) => !s.outRef && session && lower(commitmentOf(s, session.keyHash)) === c);
  };

  /** Re-derived salts replace anything held for the same bids, so a bad backup is overwritten. */
  const rederive = async (): Promise<string> => {
    if (!session) throw new Error("Connect a preprod wallet first.");
    const found = await recoverSalts(session, loanId, mineSealed, allRates);
    persist(mergeBids(stored.filter((s) => !found.some((f) => sameRef(f.outRef, s.outRef))), found));
    setProblem(null);
    return found.length === mineSealed.length ? `Re-derived ${bidsWord(found.length)} from your wallet.` : `Re-derived ${found.length} of ${mineSealed.length} bids. The rest were not committed from this wallet.`;
  };

  const reveal = async () => {
    if (!session) return;
    setProblem(null);
    setBusy(true);
    try {
      let have = stored;
      if (mineSealed.some((b) => !resolve(have, b))) {
        const found = await recoverSalts(session, loanId, mineSealed, allRates);
        have = mergeBids(have, found);
        persist(have);
      }
      const ready: { outRef: OutRef; rateBps: number; salt: string }[] = [];
      for (const b of mineSealed) {
        const s = resolve(have, b);
        if (!s) {
          setProblem(`No salt was found for bid ${shortHash(b.ref.txHash)}. Restore your backup file or re-derive from your wallet.`);
          return;
        }
        if (b.datum.state.kind === "Sealed" && lower(commitmentOf(s, session.keyHash)) !== lower(b.datum.state.commitment)) {
          setProblem(`This backup does not match bid ${shortHash(b.ref.txHash)}. Re-derive from your wallet.`);
          return;
        }
        ready.push({ outRef: b.ref, rateBps: s.rateBps, salt: s.salt });
      }
      void tx({ doing: `Revealing ${bidsWord(ready.length)}`, done: `${bidsWord(ready.length)} revealed` }, async ({ signing }) => {
        signing();
        return session.reveal(loanId, ready);
      });
    } catch (e) {
      setProblem(plainReason(e));
    } finally {
      setBusy(false);
    }
  };

  const revealOpen = chainReady && now > t.commitDeadline && now <= t.revealDeadline;
  const phase = datum.phase;
  const clearing = phase.kind === "Settled" ? ({ kind: "clear", rateBps: phase.rateBps, accepted: phase.accepted, takeAtRate: phase.takeAtRate } as const) : null;

  // ---- after close
  const rows = mine.map((b) => {
    const st = b.datum.state;
    const short = shortHash(b.ref.txHash);
    const private_ = stored.find((s) => sameRef(s.outRef, b.ref))?.rateBps;
    let status = "Waiting for the auction to close";
    let action: { label: string; doing: string; done: string; run: () => Promise<{ txHash: string }> } | null = null;
    let won = false;
    const refund = { label: "Refund bid", doing: `Refunding bid ${short}`, done: `Bid ${short} refunded`, run: () => session!.refund(b.ref) };
    if (st.kind === "Sealed") {
      status = stage === "funding" || stage === "failed" ? "Never revealed" : stage === "cancelled" ? "Cancelled" : private_ !== undefined ? `Sealed at ${formatRate(private_)}` : "Sealed";
      if (stage === "cancelled") action = refund;
      else if (stage === "funding" || stage === "failed") action = { label: "Settle bid", doing: `Settling bid ${short}`, done: `Bid ${short} settled`, run: () => session!.settle(b.ref) };
    } else if (stage === "cancelled") {
      status = `Revealed at ${formatRate(st.rateBps)}`;
      action = refund;
    } else if (stage === "failed") {
      status = `Revealed at ${formatRate(st.rateBps)}. The auction did not fill`;
      action = refund;
    } else if (stage === "funding" && clearing) {
      won = wins(st.rateBps, st.seq, clearing);
      if (!won) {
        status = `Lost at ${formatRate(st.rateBps)}`;
        action = refund;
      } else if (phase.kind === "Settled" && now > 0 && now <= phase.loanStart) {
        status = `Won at ${formatRate(st.rateBps)}`;
        action = { label: "Fund bid", doing: `Funding bid ${short}`, done: `Bid ${short} funded`, run: () => session!.fund(b.ref) };
      } else {
        status = `Won at ${formatRate(st.rateBps)}. The funding window ended`;
        action = refund;
      }
    } else {
      status = `Revealed at ${formatRate(st.rateBps)}`;
    }
    return { b, short, status, action, won };
  });

  const showCommit = stage === "bidding";
  const showReveal = (stage === "bidding" || stage === "reveal") && (mineSealed.length > 0 || stage === "reveal");
  const showRows = stage !== "bidding" && rows.length > 0;
  const lotAmount = formatAda(t.lot + BID_EXTRA_LOVELACE);

  return (
    <section aria-labelledby="bid-title" className="flex flex-col gap-4 border-t-2 border-paper pt-4 text-paper">
      <h2 id="bid-title" className="text-h3">
        Your bid
      </h2>
      {!gate.allowed && <p className="border-l-2 border-paper pl-2 text-caption">{gate.reason}</p>}

      {showCommit && (
        <>
          <RateLadder valueBps={rate} tickBps={t.tickBps} maxBps={t.maxRateBps} onChange={setRate} />
          <div className="flex items-center justify-between">
            <span id="lots-label" className="text-body font-medium">
              Lots
            </span>
            <div role="group" aria-labelledby="lots-label" className="flex items-center gap-2">
              <button type="button" aria-label="Fewer lots" disabled={lots <= 1} onClick={() => setLots(lots - 1)} className="num h-8 w-8 rounded-control border border-guilloche text-paper disabled:opacity-40">
                -
              </button>
              <output className="num w-8 text-center text-lead" aria-live="polite">
                {lots}
              </output>
              <button type="button" aria-label="More lots" disabled={lots >= t.targetLots} onClick={() => setLots(lots + 1)} className="num h-8 w-8 rounded-control border border-guilloche text-paper disabled:opacity-40">
                +
              </button>
            </div>
          </div>
          <MorphingDialog transition={{ type: "spring", stiffness: 320, damping: 32, mass: 0.9 }}>
            <MorphingDialogTrigger disabled={blocked || !chainReady} className="bg-paper px-3 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light" style={{ borderRadius: 6 }}>
              Commit {bidsWord(lots)}
            </MorphingDialogTrigger>
            <MorphingDialogContainer>
              <MorphingDialogContent className="paper-surface print-edge mx-4 w-full max-w-lg p-6 shadow-[0_18px_40px_-12px_rgba(20,38,58,0.55)]" style={{ borderRadius: 10 }}>
                {session && <CommitSummary session={session} loanId={loanId} rate={rate} lots={lots} firstNonce={firstNonce} lotAmount={lotAmount} onConfirm={confirmCommit} />}
                <MorphingDialogClose className="top-4 right-4 text-ink" />
              </MorphingDialogContent>
            </MorphingDialogContainer>
          </MorphingDialog>
        </>
      )}

      {showReveal && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={blocked || busy || !revealOpen} onClick={reveal} className="rounded-control bg-paper px-3 py-2 text-body font-medium text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-light">
            Reveal my bids
          </button>
          <p className="min-w-0 flex-1 text-caption text-guilloche-light">
            {revealOpen
              ? mineSealed.length === 0
                ? "You have no sealed bids in this auction."
                : `${bidsWord(mineSealed.length)} ready to reveal.`
              : chainReady && now > t.revealDeadline
                ? "The reveal window has ended."
                : "Reveals open when commits close, on chain time."}
          </p>
        </div>
      )}

      {problem && (
        <p role="alert" className="border-l-2 border-paper pl-2 text-body">
          {problem}
        </p>
      )}

      {showRows && (
        <table className="font-condensed num w-full text-body">
          <caption className="sr-only">Your bids in this auction</caption>
          <tbody>
            {rows.map(({ b, short, status, action, won }) => (
              <tr key={`${b.ref.txHash}#${b.ref.outputIndex}`} className="border-t border-guilloche/40 align-top" data-testid={`my-bid-${won ? "won" : "other"}`}>
                <th scope="row" className="py-2 pr-2 text-left font-normal">
                  <span className="block">Bid {short}</span>
                  <span className="block text-caption text-guilloche-light">{status}</span>
                  {won && (
                    <span className="gilt-foil mt-1 inline-block rounded-paper px-1.5 text-caption font-medium text-ink" data-testid="win-stamp">
                      Winning lot
                    </span>
                  )}
                </th>
                <td className="py-2 text-right">
                  {action && (
                    <button
                      type="button"
                      disabled={blocked || !chainReady}
                      onClick={() => void tx({ doing: action.doing, done: action.done }, async ({ signing }) => (signing(), action.run()))}
                      className="rounded-control bg-paper px-3 py-1.5 text-caption text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:text-guilloche-light"
                    >
                      {action.label}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {mine.length === 0 && stage !== "bidding" && session && <p className="text-body">You have no bids in this auction.</p>}

      <hr className="double-rule" />
      <SaltBackup
        loanId={loanId}
        count={stored.length}
        {...(blocked ? { disabledReason: gate.reason ?? "Connect a preprod wallet" } : {})}
        onImport={(imported) => persist(mergeBids(stored, imported))}
        onRederive={rederive}
      />
    </section>
  );
}
