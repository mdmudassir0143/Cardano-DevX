import { type CertView } from "gilt-off-chain/browser";
import { useId, useState } from "react";
import { MorphingDialog, MorphingDialogClose, MorphingDialogContainer, MorphingDialogContent, MorphingDialogDescription, MorphingDialogTitle, MorphingDialogTrigger, useMorphingDialog } from "@/components/ui/morphing-dialog";
import { BondCertificate } from "../../art/BondCertificate";
import { stakeKeyHash } from "../../lib/address";
import { shortHash } from "../../lib/format";
import type { LoanCtx } from "./ctx";

/** A recipient must be a preprod stake address with a key credential; returns its hash or the fix. */
export function parseRecipient(text: string): { hash: string } | { error: string } {
  const t = text.trim();
  if (t === "") return { error: "Paste the recipient's stake address. It starts with stake_test1." };
  const s = stakeKeyHash(t);
  if (!s) return { error: "That is not a stake address. Paste the recipient's stake address, which starts with stake_test1, not their payment address." };
  if (s.network !== 0) return { error: "That stake address is for mainnet. Paste a preprod address that starts with stake_test1." };
  return { hash: s.hash };
}

function TransferForm({ ctx, cert }: { ctx: LoanCtx; cert: CertView }) {
  const { setIsOpen } = useMorphingDialog();
  const id = useId();
  const [text, setText] = useState("");
  const parsed = parseRecipient(text);
  const showError = text.trim() !== "" && "error" in parsed;
  const blocked = ctx.gateReason;
  const can = !blocked && !!ctx.session && "hash" in parsed;
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!can || !("hash" in parsed)) return;
        ctx.run({ doing: "Transferring the certificate", done: "Certificate transferred" }, (s) => s.transfer(cert.ref, parsed.hash));
        setIsOpen(false);
      }}
    >
      <label htmlFor={id} className="text-body font-medium">
        Recipient stake address
      </label>
      <input id={id} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={showError} aria-describedby={`${id}-hint`} placeholder="stake_test1…" className="font-condensed w-full rounded-control border border-guilloche bg-transparent px-3 py-2 text-body text-ink" />
      <p id={`${id}-hint`} role={showError ? "alert" : undefined} className="text-caption text-guilloche-text">
        {showError && "error" in parsed ? parsed.error : "The certificate keeps its loan, its coupon step and its claim on the collateral. Only the owner changes."}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {blocked && <span className="mr-auto text-caption text-guilloche-text">{blocked}.</span>}
        <button type="button" onClick={() => setIsOpen(false)} className="rounded-control border border-guilloche px-3 py-2 text-body">
          Not now
        </button>
        <button type="submit" disabled={!can} className="rounded-control bg-ink px-4 py-2 text-body font-medium text-paper disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-text">
          Transfer
        </button>
      </div>
    </form>
  );
}

export function CertificatesTab({ ctx, treasury }: { ctx: LoanCtx; treasury: string }) {
  const { m, loan } = ctx;
  const terms = loan.auction.datum.terms;
  if (ctx.certs.length === 0) {
    return <p className="max-w-prose text-body">{ctx.gateReason ? `${ctx.gateReason} to see the certificates you hold.` : "You hold no certificates of this loan. Certificates go to the bidders whose lots were funded."}</p>;
  }
  const face = (c: CertView) => (
    <BondCertificate loanId={c.datum.loanId} treasury={treasury} lot={terms.lot} rateBps={m.rateBps} periods={m.periods} start={c.datum.start} step={c.step} holder={shortHash(c.holder.hash)} />
  );
  return (
    <ul className="grid gap-6 md:grid-cols-2">
      {ctx.certs.map((c) => (
        <li key={`${c.ref.txHash}#${c.ref.outputIndex}`}>
          <MorphingDialog transition={{ type: "spring", stiffness: 320, damping: 32, mass: 0.9 }}>
            <MorphingDialogTrigger className="block w-full text-left" style={{ borderRadius: 2 }}>
              <span className="sr-only">Open certificate {shortHash(c.ref.txHash)}, coupon {c.step} of {m.periods}</span>
              {face(c)}
            </MorphingDialogTrigger>
            <MorphingDialogContainer>
              <MorphingDialogContent className="paper-surface on-paper mx-4 max-h-[92vh] w-full max-w-3xl overflow-y-auto p-4 shadow-[0_18px_40px_-12px_rgba(20,38,58,0.55)] sm:p-6" style={{ borderRadius: 10 }}>
                <MorphingDialogTitle className="text-h3">Certificate {shortHash(c.ref.txHash)}</MorphingDialogTitle>
                <MorphingDialogDescription disableLayoutAnimation>
                  <p className="mt-1 text-body">
                    One lot of loan {shortHash(c.datum.loanId)}, at coupon {c.step} of {m.periods}.
                  </p>
                  <div className="mt-4">{face(c)}</div>
                  <TransferForm ctx={ctx} cert={c} />
                </MorphingDialogDescription>
                <MorphingDialogClose className="top-4 right-4 text-ink" />
              </MorphingDialogContent>
            </MorphingDialogContainer>
          </MorphingDialog>
        </li>
      ))}
    </ul>
  );
}
