import { FloatingInput } from "@/components/watermelon/floating-input";
import { BondCertificate } from "../../art/BondCertificate";
import { inspectAddress } from "../../lib/address";
import { formatAda } from "../../lib/format";
import { AuthPicker, type AuthState, walletHash } from "./AuthPicker";
import { Schedule } from "./Schedule";
import { SMART_WALLET_PAYOUT, type Draft, type TermsNumbers } from "./terms";

/** Why the payout cannot be used, or undefined when it is fine or empty. */
export function payoutError(draft: Draft, auth: AuthState): string | undefined {
  const text = draft.payout.trim();
  if (text === "") return undefined;
  const info = inspectAddress(text);
  if (!info) return "That is not a Cardano address. Paste an address starting with addr_test, or leave this empty to use your wallet.";
  if (info.network !== 0) return "That address is for mainnet. Use a preprod address, starting with addr_test.";
  if (auth.kind === "smartWallet") {
    const w = walletHash(auth.walletAddress);
    if ("hash" in w && info.paymentIsScript && info.paymentHash === w.hash) return SMART_WALLET_PAYOUT;
  }
  return undefined;
}

export function ReviewStep({
  draft,
  n,
  now,
  walletAddress,
  auth,
  onAuth,
  onPayout,
  onReadProposal,
  canRead,
  payoutIssue,
}: {
  draft: Draft;
  n: TermsNumbers;
  now: number;
  walletAddress: string | undefined;
  auth: AuthState;
  onAuth: (a: AuthState) => void;
  onPayout: (v: string) => void;
  onReadProposal: () => void;
  canRead: boolean;
  payoutIssue: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-8">
      <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div>
          <BondCertificate specimen loanId={"0".repeat(64)} treasury={draft.name.trim() || "your treasury"} lot={n.lot} rateBps={n.maxRateBps} periods={n.periods} start={now} step={0} holder="the bearer" />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body lg:mt-4">
          <dt className="text-guilloche-text">You receive up to</dt>
          <dd className="num text-right font-display text-lead">{formatAda(n.lot * BigInt(n.targetLots))}</dd>
          <dt className="text-guilloche-text">Clears from</dt>
          <dd className="num text-right">
            {n.minFillLots} of {n.targetLots} lots
          </dd>
          <dt className="text-guilloche-text">Rate ceiling</dt>
          <dd className="num text-right">{(n.maxRateBps / 100).toFixed(2)}% a year</dd>
          <dt className="text-guilloche-text">Locked collateral</dt>
          <dd className="num text-right">{n.collateral.quantity.toLocaleString("en-US")} units</dd>
        </dl>
      </div>

      <hr className="double-rule" />
      <section aria-labelledby="schedule-title">
        <h3 id="schedule-title" className="text-h3">
          Repayment schedule
        </h3>
        <div className="mt-3">
          <Schedule n={n} now={now} />
        </div>
      </section>

      <hr className="double-rule" />
      <AuthPicker value={auth} onChange={onAuth} onReadProposal={onReadProposal} canRead={canRead} />

      <section aria-labelledby="payout-title" className="max-w-xl">
        <h3 id="payout-title" className="text-h3">
          Where the money goes
        </h3>
        <div className="mt-3">
          <FloatingInput
            label="Payout address"
            value={draft.payout}
            onValueChange={onPayout}
            error={payoutIssue}
            hint={walletAddress ? "Principal and returned collateral go here. Empty uses your wallet address." : "Principal and returned collateral go here. Empty uses your connected wallet."}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </section>
    </div>
  );
}
