// /borrow. Three numbered steps in a TransitionPanel: terms, collateral, review.
// The route module is lazy, and `./chain` (off-chain builders and Mesh) is loaded
// from here only once a wallet is connected or a deployment needs its bounds.

import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { TransitionPanel } from "@/components/ui/transition-panel";
import { useReducedMotion } from "motion/react";
import { useTx } from "../../app/TxToasts";
import { useChainNow } from "../../lib/chain-time";
import { useGilt } from "../../lib/query-context";
import { useActionGate, useWallet } from "../../lib/wallet-context";
import { type AuthState, INITIAL_AUTH, parseOutRef, walletHash } from "./AuthPicker";
import type { AuthChoice, BorrowSession, WalletAsset } from "./chain";
import { CollateralStep } from "./CollateralStep";
import { payoutError, ReviewStep } from "./ReviewStep";
import { type Bounds, collateralErrors, type Draft, EMPTY_DRAFT, EXAMPLE_BOUNDS, termsErrors, toNumbers } from "./terms";
import { TermsStep } from "./TermsStep";

function useBorrowSession(): BorrowSession | null {
  const wallet = useWallet();
  const { deployment, query } = useGilt();
  const [session, setSession] = useState<BorrowSession | null>(null);
  const name = wallet.status === "connected" && wallet.networkId === 0 ? wallet.name : null;
  useEffect(() => {
    setSession(null);
    if (!name) return;
    let cancelled = false;
    import("./chain")
      .then((m) => m.openBorrowSession({ walletName: name, ...(deployment ? { deployment } : {}), query }))
      .then(
        (s) => !cancelled && setSession(s),
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [name, deployment, query]);
  return session;
}

function useBounds(): Bounds {
  const { deployment, query } = useGilt();
  const [bounds, setBounds] = useState<Bounds>(EXAMPLE_BOUNDS);
  useEffect(() => {
    if (!deployment) return;
    let cancelled = false;
    import("./chain")
      .then((m) => m.loadBounds(deployment, query))
      .then(
        (b) => !cancelled && setBounds(b),
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [deployment, query]);
  return bounds;
}

const STEPS = ["Terms", "Collateral", "Review"] as const;

/** Engraved step rail: numerals in the display face, a hatched rule behind the current one. */
function Steps({ step, onGo, reachable }: { step: number; onGo: (i: number) => void; reachable: number }) {
  return (
    <ol className="flex flex-wrap gap-x-8 gap-y-2" aria-label="Steps">
      {STEPS.map((label, i) => (
        <li key={label} aria-current={i === step ? "step" : undefined} className="flex items-baseline gap-2">
          <span className={`num font-display text-h2 ${i === step ? "text-ink" : "text-guilloche-text"}`} aria-hidden="true">
            {i + 1}
          </span>
          <button type="button" disabled={i > reachable} onClick={() => onGo(i)} className={`text-lead underline-offset-4 ${i === step ? "font-medium underline decoration-2" : "text-guilloche-text enabled:hover:underline"} disabled:cursor-default`}>
            <span className="sr-only">Step {i + 1}: </span>
            {label}
          </button>
        </li>
      ))}
    </ol>
  );
}

export default function BorrowPage() {
  const tx = useTx();
  const gate = useActionGate();
  const wallet = useWallet();
  const session = useBorrowSession();
  const bounds = useBounds();
  const now = useChainNow();
  const reduce = useReducedMotion();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [auth, setAuth] = useState<AuthState>(INITIAL_AUTH);
  const [assets, setAssets] = useState<WalletAsset[] | undefined>();
  const [created, setCreated] = useState<string | null>(null);

  useEffect(() => {
    setAssets(undefined);
    if (!session) return;
    let cancelled = false;
    session.assets().then(
      (a) => !cancelled && setAssets(a),
      () => !cancelled && setAssets([]),
    );
    return () => {
      cancelled = true;
    };
  }, [session]);

  const set = (k: keyof Draft, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const tErrors = useMemo(() => termsErrors(draft, bounds), [draft, bounds]);
  const cErrors = useMemo(() => collateralErrors(draft), [draft]);
  const numbers = useMemo(() => toNumbers(draft, bounds), [draft, bounds]);
  const payoutIssue = payoutError(draft, auth);

  const termsOk = Object.keys(tErrors).length === 0;
  const collateralOk = Object.keys(cErrors).length === 0;
  const reachable = termsOk ? (collateralOk ? 2 : 1) : 0;
  const go = (i: number) => {
    setDir(i > step ? 1 : -1);
    setStep(i);
  };

  const authReady = auth.kind === "key" || (auth.kind === "smartWallet" && "hash" in walletHash(auth.walletAddress)) || (auth.kind === "dao" && !!auth.proposal);
  const reasons = [
    !gate.allowed && (gate.reason ?? "Connect a preprod wallet"),
    gate.allowed && !session && "Opening your wallet",
    now === 0 && "Waiting for the chain time",
    bounds.paused && "The protocol is paused, so no auction can be created",
    !!payoutIssue && "Fix the payout address",
    !authReady && "Complete the borrower signature",
  ].filter((r): r is string => typeof r === "string");

  const readProposal = async () => {
    const ref = parseOutRef(auth.outref);
    if (!ref || !session) return;
    setAuth((a) => ({ ...a, reading: true, proposal: undefined, proposalError: undefined }));
    try {
      const proposal = await session.readProposal(ref);
      setAuth((a) => ({ ...a, reading: false, proposal }));
    } catch (e) {
      setAuth((a) => ({ ...a, reading: false, proposalError: `Could not read that output: ${e instanceof Error ? e.message : "unknown error"}. Check the hash and index.` }));
    }
  };

  const create = () => {
    if (!session || !numbers) return;
    const choice: AuthChoice = auth.kind === "key" ? { kind: "key" } : auth.kind === "smartWallet" ? { kind: "smartWallet", address: auth.walletAddress } : { kind: "dao", ref: parseOutRef(auth.outref)! };
    const commitDeadline = Math.round(now + numbers.commitMs);
    const name = draft.name.trim();
    void tx({ doing: "Creating the auction", done: "Auction created" }, async ({ signing }) => {
      signing();
      const r = await session.create({
        lot: numbers.lot,
        targetLots: numbers.targetLots,
        minFillLots: numbers.minFillLots,
        maxRateBps: numbers.maxRateBps,
        intervalMs: numbers.intervalMs,
        periods: numbers.periods,
        graceMs: numbers.graceMs,
        fundingWindowMs: numbers.fundingMs,
        commitDeadline,
        revealDeadline: commitDeadline + Math.round(numbers.revealMs),
        collateral: numbers.collateral,
        ...(draft.payout.trim() ? { payout: draft.payout.trim() } : {}),
        ...(name ? { display: { name } } : {}),
        auth: choice,
      });
      setCreated(r.loanId);
      return r;
    });
  };

  const variants = reduce
    ? { enter: { opacity: 1 }, center: { opacity: 1 }, exit: { opacity: 1 } }
    : { enter: (d: number) => ({ opacity: 0, x: 24 * d }), center: { opacity: 1, x: 0 }, exit: (d: number) => ({ opacity: 0, x: -24 * d }) };

  const nextDisabled = step === 0 ? !termsOk : !collateralOk;

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-h1">Borrow</h1>
        <p className="mt-2 text-body text-guilloche-light">Raise ADA against locked collateral. Lenders bid sealed rates and the lowest clearing rate sets your cost.</p>
      </header>

      <div className="paper-surface on-paper print-edge relative rounded-paper p-5 sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-2 opacity-60" style={{ backgroundImage: "repeating-linear-gradient(135deg, var(--guilloche) 0 1px, transparent 1px 5px)" }} />
        <div className="mt-2">
          <Steps step={step} onGo={go} reachable={reachable} />
        </div>
        <hr className="double-rule my-5" />

        <TransitionPanel activeIndex={step} custom={dir} variants={variants} transition={{ duration: reduce ? 0 : 0.24, ease: [0.23, 1, 0.32, 1] }}>
          {[
            <section key="terms" aria-labelledby="step-terms">
              <h2 id="step-terms" className="mb-5 text-h2">Terms</h2>
              <TermsStep draft={draft} errors={tErrors} bounds={bounds} set={set} />
            </section>,
            <section key="collateral" aria-labelledby="step-collateral">
              <h2 id="step-collateral" className="mb-5 text-h2">Collateral</h2>
              <CollateralStep draft={draft} errors={cErrors} set={set} assets={assets} walletReady={!!session} />
            </section>,
            <section key="review" aria-labelledby="step-review">
              <h2 id="step-review" className="mb-5 text-h2">Review</h2>
              {numbers ? (
                <ReviewStep
                  draft={draft}
                  n={numbers}
                  now={now}
                  walletAddress={session?.address}
                  auth={auth}
                  onAuth={setAuth}
                  onPayout={(v) => set("payout", v.trim())}
                  onReadProposal={() => void readProposal()}
                  canRead={!!session}
                  payoutIssue={payoutIssue}
                />
              ) : (
                <p className="text-body">Go back and fix the highlighted fields before you review.</p>
              )}
            </section>,
          ]}
        </TransitionPanel>

        <hr className="double-rule my-6" />
        <div className="flex flex-wrap items-center gap-3">
          {step > 0 && (
            <button type="button" onClick={() => go(step - 1)} className="rounded-control border border-ink px-4 py-2 text-body text-ink">
              Back
            </button>
          )}
          {step < 2 ? (
            <>
              <button type="button" disabled={nextDisabled} onClick={() => go(step + 1)} className="rounded-control bg-ink px-4 py-2 text-body font-medium text-paper disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-text">
                Next: {STEPS[step + 1]!.toLowerCase()}
              </button>
              {nextDisabled && <p className="text-caption text-oxblood">Fix the highlighted fields to continue.</p>}
            </>
          ) : created ? (
            <p role="status" className="flex flex-wrap items-center gap-3 text-body">
              Auction created.
              <Link to={`/auction/${created}`} className="rounded-control bg-ink px-4 py-2 font-medium text-paper">
                Open the auction
              </Link>
            </p>
          ) : (
            <>
              <button type="button" disabled={reasons.length > 0 || !numbers} onClick={create} className="rounded-control bg-ink px-4 py-2 text-body font-medium text-paper disabled:border disabled:border-guilloche disabled:bg-transparent disabled:font-normal disabled:text-guilloche-text">
                Create auction
              </button>
              {reasons[0] && <p className="border-l-2 border-ink pl-2 text-caption">{reasons[0]}</p>}
            </>
          )}
          {wallet.status === "connected" && wallet.networkId !== 0 && null}
        </div>
      </div>
    </div>
  );
}
