import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { explorerTxUrl } from "../lib/env";
import { plainReason } from "../lib/errors";
import { shortHash } from "../lib/format";

type Label = { doing: string; done: string };
type Toast = { id: number; kind: "doing" | "done" | "failed"; text: string; detail?: string; txHash?: string };
type Run = (label: Label, run: () => Promise<{ txHex: string }>) => Promise<void>;

const TxContext = createContext<Run>(async () => {
  throw new Error("useTx must be used inside <TxToasts>");
});

/** Runs a transaction action under one name: "Committing 2 bids" then "2 bids committed", or the mapped failure. */
export const useTx = () => useContext(TxContext);

export function TxToasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const put = useCallback((t: Toast) => setToasts((all) => (all.some((x) => x.id === t.id) ? all.map((x) => (x.id === t.id ? t : x)) : [...all, t])), []);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((x) => x.id !== id)), []);

  const run = useCallback<Run>(
    async (label, action) => {
      const id = next.current++;
      put({ id, kind: "doing", text: label.doing });
      try {
        const { txHex } = await action();
        put({ id, kind: "done", text: label.done, txHash: txHex });
        setTimeout(() => dismiss(id), 12_000);
      } catch (e) {
        put({ id, kind: "failed", text: `${label.doing} failed`, detail: plainReason(e) });
      }
    },
    [put, dismiss],
  );

  const value = useMemo(() => run, [run]);
  return (
    <TxContext.Provider value={value}>
      {children}
      <div className="fixed right-4 bottom-4 z-50 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-3" role="region" aria-label="Transactions" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="on-paper print-edge rounded-popover p-3 text-body" data-state={t.kind}>
            <p className="font-medium">{t.text}</p>
            {t.kind === "doing" && <p className="text-caption text-muted-foreground">Check your wallet to sign.</p>}
            {t.kind === "failed" && <p className="mt-1 text-caption">{t.detail}</p>}
            {t.kind === "done" && t.txHash && (
              <a className="text-caption underline underline-offset-2" href={explorerTxUrl(t.txHash)} target="_blank" rel="noreferrer">
                View {shortHash(t.txHash)} on the explorer
              </a>
            )}
            {t.kind !== "doing" && (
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
