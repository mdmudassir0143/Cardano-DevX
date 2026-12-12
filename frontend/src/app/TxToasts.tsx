import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { explorerTxUrl } from "../lib/env";
import { plainReason } from "../lib/errors";
import { shortHash } from "../lib/format";

export type TxLabel = { doing: string; done: string };
/** `run` builds, signs and submits; it calls `stage.signing()` when the wallet prompt opens and returns the submitted transaction's hash. */
export type TxRun = (stage: { signing: () => void }) => Promise<{ txHash: string }>;
type Run = (label: TxLabel, run: TxRun) => Promise<void>;

type Stage = "building" | "signing" | "submitted" | "confirmed" | "failed";
type Toast = { id: number; stage: Stage; text: string; detail?: string; txHash?: string };

const STATUS: Record<Exclude<Stage, "failed">, string> = {
  building: "Building the transaction.",
  signing: "Waiting for your signature. Check your wallet.",
  submitted: "Submitted. Waiting for the chain to confirm it.",
  confirmed: "Confirmed on chain.",
};

const TxContext = createContext<Run>(async () => {
  throw new Error("useTx must be used inside <TxToasts>");
});

/**
 * Runs a transaction action under one name through the states building,
 * waiting for signature, submitted, confirmed (or failed with a plain reason):
 * "Committing 2 bids" becomes "2 bids committed".
 */
export const useTx = () => useContext(TxContext);

export function TxToasts({ children, confirm, pollMs = 5000, giveUpMs = 15 * 60_000 }: { children: ReactNode; confirm?: (txHash: string) => Promise<boolean>; pollMs?: number; giveUpMs?: number }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const put = useCallback((t: Toast) => setToasts((all) => (all.some((x) => x.id === t.id) ? all.map((x) => (x.id === t.id ? t : x)) : [...all, t])), []);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((x) => x.id !== id)), []);

  const run = useCallback<Run>(
    async (label, action) => {
      const id = next.current++;
      put({ id, stage: "building", text: label.doing });
      let txHash: string;
      try {
        ({ txHash } = await action({ signing: () => put({ id, stage: "signing", text: label.doing }) }));
      } catch (e) {
        put({ id, stage: "failed", text: `${label.doing} failed`, detail: plainReason(e) });
        return;
      }
      put({ id, stage: "submitted", text: label.doing, txHash });
      if (!confirm) return;
      const started = Date.now();
      while (alive.current && Date.now() - started < giveUpMs) {
        if (await confirm(txHash)) {
          put({ id, stage: "confirmed", text: label.done, txHash });
          setTimeout(() => dismiss(id), 12_000);
          return;
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
    },
    [put, dismiss, confirm, pollMs, giveUpMs],
  );

  const value = useMemo(() => run, [run]);
  return (
    <TxContext.Provider value={value}>
      {children}
      <div className="fixed right-4 bottom-4 z-50 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-3" role="region" aria-label="Transactions" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="on-paper print-edge rounded-popover p-3 text-body" data-stage={t.stage}>
            <p className="font-medium">{t.text}</p>
            <p className="text-caption text-muted-foreground">{t.stage === "failed" ? t.detail : STATUS[t.stage]}</p>
            {t.txHash && (
              <a className="text-caption underline underline-offset-2" href={explorerTxUrl(t.txHash)} target="_blank" rel="noreferrer">
                View {shortHash(t.txHash)} on the explorer
              </a>
            )}
            {(t.stage === "confirmed" || t.stage === "failed") && (
              <button className="mt-2 block rounded-control text-caption underline underline-offset-2" onClick={() => dismiss(t.id)}>
                Dismiss
              </button>
            )}
          </div>
        ))}
      </div>
    </TxContext.Provider>
  );
}
