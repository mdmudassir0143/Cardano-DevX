import { useId } from "react";
import { FloatingInput } from "@/components/watermelon/floating-input";
import { inspectAddress } from "../../lib/address";
import { shortHash } from "../../lib/format";
import type { ProposalInfo } from "./chain";

export type AuthKind = "key" | "smartWallet" | "dao";

export interface AuthState {
  kind: AuthKind;
  /** Smart wallet: the wallet's script address. */
  walletAddress: string;
  /** DAO: the winning proposal output, as `txhash#index`. */
  outref: string;
  proposal?: ProposalInfo | undefined;
  proposalError?: string | undefined;
  reading?: boolean;
}

export const INITIAL_AUTH: AuthState = { kind: "key", walletAddress: "", outref: "" };

export const parseOutRef = (text: string): { txHash: string; outputIndex: number } | null => {
  const m = /^([0-9a-f]{64})#(\d{1,4})$/i.exec(text.trim());
  return m ? { txHash: m[1]!.toLowerCase(), outputIndex: Number(m[2]) } : null;
};

/** The smart wallet's script hash when `address` is a script address, else a reason it is not usable. */
export function walletHash(address: string): { hash: string } | { error: string } {
  if (address.trim() === "") return { error: "Enter the smart wallet's address." };
  const info = inspectAddress(address);
  if (!info) return { error: "That is not a Cardano address. Paste the wallet's address, starting with addr_test." };
  if (!info.paymentIsScript) return { error: "That address is held by a key, not a script. Paste the smart wallet's script address." };
  return { hash: info.paymentHash };
}

const OPTIONS: { kind: AuthKind; label: string; note: string }[] = [
  { kind: "key", label: "Your wallet key", note: "You sign this and every later borrower action." },
  { kind: "smartWallet", label: "Smart wallet", note: "A council wallet signs. Enter its address." },
  { kind: "dao", label: "DAO", note: "A passed proposal approves. Enter its output." },
];

export function AuthPicker({ value, onChange, onReadProposal, canRead }: { value: AuthState; onChange: (v: AuthState) => void; onReadProposal: () => void; canRead: boolean }) {
  const id = useId();
  const wallet = value.kind === "smartWallet" && value.walletAddress ? walletHash(value.walletAddress) : null;
  const ref = value.outref ? parseOutRef(value.outref) : null;
  return (
    <fieldset className="min-w-0">
      <legend className="text-h3">Who signs as the borrower</legend>
      <div className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (
          <label key={o.kind} className={`flex cursor-pointer flex-col border-t-2 pt-2 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-verdigris ${value.kind === o.kind ? "border-ink" : "border-guilloche/50"}`}>
            <span className="flex items-center gap-2 text-body font-medium">
              <input type="radio" name={`${id}-auth`} checked={value.kind === o.kind} onChange={() => onChange({ ...value, kind: o.kind })} className="size-4 accent-ink outline-none" />
              {o.label}
            </span>
            <span className="mt-1 text-caption text-guilloche-text">{o.note}</span>
          </label>
        ))}
      </div>

      {value.kind === "smartWallet" && (
        <div className="mt-4 max-w-xl">
          <FloatingInput
            label="Smart wallet address"
            value={value.walletAddress}
            onValueChange={(v) => onChange({ ...value, walletAddress: v.trim() })}
            error={wallet && "error" in wallet ? wallet.error : undefined}
            hint={wallet && "hash" in wallet ? `Script hash ${shortHash(wallet.hash)}. The auction will record this wallet as borrower.` : "The wallet's script address, not one of its member keys."}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      )}

      {value.kind === "dao" && (
        <div className="mt-4 max-w-xl">
          <FloatingInput
            label="Proposal output (tx hash#index)"
            value={value.outref}
            onValueChange={(v) => onChange({ ...value, outref: v.trim(), proposal: undefined, proposalError: undefined })}
            error={value.outref && !ref ? "Use the transaction hash, a #, then the output index, for example 9a…f1#0." : value.proposalError}
            hint="The proposal that won the vote and approves this create."
            autoComplete="off"
            spellCheck={false}
          />
          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={onReadProposal} disabled={!ref || !canRead || value.reading} className="rounded-control border border-ink px-3 py-1.5 text-body text-ink disabled:border-guilloche disabled:text-guilloche-text">
              {value.reading ? "Reading the proposal" : "Read proposal"}
            </button>
            {value.proposal && (
              <p role="status" className="text-body text-verdigris-text">
                Proposal found: {shortHash(value.proposal.nft)}
              </p>
            )}
            {!canRead && <p className="text-caption text-guilloche-text">Connect a preprod wallet to read it.</p>}
          </div>
        </div>
      )}
    </fieldset>
  );
}
