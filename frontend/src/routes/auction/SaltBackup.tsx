import { useId, useState } from "react";
import FileUpload from "@/components/kokonutui/file-upload";
import { exportBackup, importBackup, type StoredBid } from "../../lib/salts";

/** Saves, restores and re-derives the salts that open sealed bids. Nothing here makes a request. */
export function SaltBackup({ loanId, count, disabledReason, onImport, onRederive }: { loanId: string; count: number; disabledReason?: string; onImport: (bids: StoredBid[]) => void; onRederive: () => Promise<string> }) {
  const id = useId();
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
      <p className="text-caption text-guilloche-light">
        Salts open your sealed bids at reveal. {count === 0 ? "This browser holds none for this auction." : `This browser holds ${count} for this auction.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={count === 0} onClick={download} className="rounded-control bg-paper px-3 py-1.5 text-caption text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:text-guilloche-light">
          Download backup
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
          className="rounded-control bg-paper px-3 py-1.5 text-caption text-ink disabled:border disabled:border-guilloche disabled:bg-transparent disabled:text-guilloche-light"
        >
          Re-derive from wallet
        </button>
      </div>
      <div className="on-paper">
        <FileUpload
          multiple={false}
          maxFiles={1}
          maxFileSize={1_000_000}
          acceptedFileTypes={[".json"]}
          onUpload={async (f) => {
            const bids = await importBackup(f);
            onImport(bids);
            setNote({ text: `Restored ${bids.length} ${bids.length === 1 ? "bid" : "bids"} from the file.` });
          }}
          onUploadError={(err) => setNote({ text: err.message, bad: true })}
        />
      </div>
      <p role={note?.bad ? "alert" : "status"} className={`min-h-[1.45em] text-caption ${note?.bad ? "text-paper" : "text-guilloche-light"}`}>
        {note?.text}
      </p>
    </section>
  );
}
