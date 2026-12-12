import { useId, useRef, useState } from "react";
import { exportBackup, importBackup, type StoredBid } from "../../lib/salts";

/** Saves, restores and re-derives the salts that open sealed bids. Nothing here makes a request. */
export function SaltBackup({ loanId, count, disabledReason, onImport, onRederive }: { loanId: string; count: number; disabledReason?: string; onImport: (bids: StoredBid[]) => void; onRederive: () => Promise<string> }) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const download = () => {
    const url = URL.createObjectURL(exportBackup(loanId));
    const a = document.createElement("a");
    a.href = url;
    a.download = `gilt-bids-${loanId.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNote({ text: "Backup downloaded. Keep it private: it holds the rates you sealed." });
  };

  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-2">
      <h3 id={`${id}-t`} className="text-lead">
        Salt backup
      </h3>
      <p className="text-caption text-guilloche-text">
        Salts open your sealed bids at reveal. {count === 0 ? "This browser holds none for this auction." : `This browser holds ${count} for this auction.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={count === 0} onClick={download} className="rounded-control border border-guilloche bg-paper px-3 py-1.5 text-caption disabled:opacity-50">
          Download backup
        </button>
        <button type="button" onClick={() => file.current?.click()} className="rounded-control border border-guilloche bg-paper px-3 py-1.5 text-caption">
          Restore from file
        </button>
        <button
          type="button"
          disabled={busy || !!disabledReason}
          title={disabledReason}
          onClick={async () => {
            setBusy(true);
            try {
              setNote({ text: await onRederive() });
            } catch (e) {
              setNote({ text: e instanceof Error ? e.message : "The wallet could not re-derive the salts. Unlock it and try again.", bad: true });
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-control border border-guilloche bg-paper px-3 py-1.5 text-caption disabled:opacity-50"
        >
          Re-derive from wallet
        </button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          aria-label="Bid backup file"
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const bids = await importBackup(f);
              onImport(bids);
              setNote({ text: `Restored ${bids.length} ${bids.length === 1 ? "bid" : "bids"} from the file.` });
            } catch (err) {
              setNote({ text: err instanceof Error ? err.message : "The file could not be read.", bad: true });
            }
          }}
        />
      </div>
      <p role={note?.bad ? "alert" : "status"} className={`min-h-[1.45em] text-caption ${note?.bad ? "text-oxblood" : "text-guilloche-text"}`}>
        {note?.text}
      </p>
    </section>
  );
}
