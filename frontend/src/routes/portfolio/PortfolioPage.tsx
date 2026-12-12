import { type AuctionSummary, type BidView } from "gilt-off-chain/browser";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { RingCenter } from "@/components/charts/ring-center";
import { RingChart } from "@/components/charts/ring-chart";
import { Ring } from "@/components/charts/ring";
import { StaleNotice } from "../../app/StaleNotice";
import { stakeKeyHash, walletAddress } from "../../lib/address";
import { formatAda, formatRate, shortHash } from "../../lib/format";
import { useLive } from "../../lib/query-context";
import { useWallet } from "../../lib/wallet-context";
import { HATCH, HatchDefs } from "../loan/Hatch";
import { formatQty } from "../loan/model";
import { bidOutcome, exposureByLoan, OUTCOME_LABEL } from "./model";

const FILLS = [HATCH.ink, HATCH.green, HATCH.ink, HATCH.green];
const LINES = ["#14263A", "#5F7F78", "#14263A", "#5F7F78"];

const th = "font-normal text-left text-guilloche-light";
const LINK = "underline decoration-guilloche underline-offset-4";

function nameOf(list: AuctionSummary[], id: string) {
  return list.find((a) => a.loanId === id)?.display?.name ?? `Treasury ${shortHash(id)}`;
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-h3">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function PortfolioPage() {
  const wallet = useWallet();
  const me = wallet.status === "connected" && wallet.networkId === 0 ? wallet : null;
  const addr = me?.changeAddress ? walletAddress(me.changeAddress) : null;
  const stake = me?.rewardAddress ? stakeKeyHash(me.rewardAddress)?.hash : undefined;
  const list = useLive("auctions", (q) => q.listAuctions(), 60_000);
  const bids = useLive(`bids-by:${addr?.paymentHash ?? "none"}`, async (q) => (addr ? q.bidsByOwner({ kind: addr.paymentIsScript ? "script" : "key", hash: addr.paymentHash }) : []));
  const certs = useLive(`certs-by:${stake ?? "none"}`, async (q) => (stake ? q.certsByHolder({ kind: "key", hash: stake }) : []));
  const coupons = useLive(`coupons-of:${addr?.bech32 ?? "none"}`, async (q) => (addr ? q.couponsOf(addr.bech32) : []));
  const auctions = list.data ?? [];
  const stale = [bids, certs, list].find((r) => r.error);

  const myBids = bids.data ?? [];
  const myCerts = certs.data ?? [];
  const myCoupons = coupons.data ?? [];
  const borrowing = addr ? auctions.filter((a) => a.borrower.kind === "key" && a.borrower.hash === addr.paymentHash) : [];

  const loansInfo = useMemo(
    () =>
      auctions.map((a) => {
        const d = a.auction.datum;
        return { loanId: a.loanId, name: a.display?.name ?? `Treasury ${shortHash(a.loanId)}`, lot: d.terms.lot, funded: d.phase.kind === "Settled" ? d.phase.accepted : 0 };
      }),
    [auctions],
  );
  const exposure = useMemo(() => exposureByLoan(myCerts, loansInfo), [myCerts, loansInfo]);
  const totalHeld = exposure.reduce((s, e) => s + e.held, 0n);

  if (!me) {
    return (
      <section>
        <h1 className="text-h2">Portfolio</h1>
        <p className="mt-3 max-w-prose text-body" data-testid="portfolio-empty">
          {wallet.status === "connected" ? "Switch your wallet to preprod to see your bids, certificates and coupons." : "Connect a preprod wallet to see your bids, certificates, coupons and loans."} Open auctions are listed on the{" "}
          <Link to="/auctions" className={LINK}>
            Auctions page
          </Link>
          .
        </p>
      </section>
    );
  }

  const nothing = myBids.length === 0 && myCerts.length === 0 && myCoupons.length === 0 && borrowing.length === 0;
  const bidRow = (b: BidView) => {
    const a = auctions.find((x) => x.loanId === b.datum.loanId);
    const outcome = a ? bidOutcome(b, a.auction.datum) : null;
    return (
      <tr key={`${b.ref.txHash}#${b.ref.outputIndex}`} className="border-t border-guilloche/40">
        <td className="py-2">
          <Link to={`/auction/${b.datum.loanId}`} className={LINK}>
            {nameOf(auctions, b.datum.loanId)}
          </Link>
        </td>
        <td>{b.datum.state.kind === "Revealed" ? formatRate(b.datum.state.rateBps) : "Hidden until you reveal it"}</td>
        <td>{outcome ? OUTCOME_LABEL[outcome] : "Loading"}</td>
        <td className="text-right">{formatAda(b.lovelace)}</td>
      </tr>
    );
  };

  return (
    <div className="flex flex-col gap-10">
      <header className="border-b border-guilloche pb-4">
        <h1 className="text-h2">Portfolio</h1>
        <p className="text-caption text-guilloche-light">Your bids, certificates, coupons and loans on preprod.</p>
      </header>
      <StaleNotice {...(stale?.error ? { error: stale.error } : {})} staleSeconds={stale?.staleSeconds ?? 0} hasData />

      {nothing && (
        <p className="max-w-prose text-body" data-testid="portfolio-empty">
          You have no bids. Open auctions are listed on the{" "}
          <Link to="/auctions" className={LINK}>
            Auctions page
          </Link>
          .
        </p>
      )}

      {exposure.length > 0 && (
        <Section id="exposure-title" title="Exposure by loan">
          <div className="paper-surface on-paper print-edge grid items-center gap-6 rounded-paper p-6 md:grid-cols-[minmax(0,20rem)_1fr]">
            <HatchDefs />
            <div className="mx-auto aspect-square w-full max-w-80" role="img" aria-label={`Exposure by loan, ${formatAda(totalHeld)} across ${exposure.length} ${exposure.length === 1 ? "loan" : "loans"}`} data-testid="exposure-ring">
              <RingChart data={exposure.slice(0, 4).map((e, i) => ({ label: e.name, value: Number(e.held / 1_000_000n), maxValue: Number(e.total / 1_000_000n), color: LINES[i % LINES.length]!, fill: FILLS[i % FILLS.length]! }))} strokeWidth={14} ringGap={6} baseInnerRadius={52}>
                {exposure.slice(0, 4).map((_, i) => (
                  <Ring key={i} index={i} showGlow={false} lineCap="butt" />
                ))}
                <RingCenter defaultLabel="held" prefix="₳ " />
              </RingChart>
            </div>
            <table className="font-condensed num w-full text-body">
              <caption className="sr-only">Principal held per loan</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>Loan</th>
                  <th scope="col" className={th}>Certificates</th>
                  <th scope="col" className="text-right font-normal text-guilloche-text">Held</th>
                  <th scope="col" className="text-right font-normal text-guilloche-text">Of the loan</th>
                </tr>
              </thead>
              <tbody>
                {exposure.map((e) => (
                  <tr key={e.loanId} className="border-t border-guilloche/40">
                    <td className="py-2">
                      <Link to={`/loan/${e.loanId}`} className={LINK}>
                        {e.name}
                      </Link>
                    </td>
                    <td>{e.certs}</td>
                    <td className="text-right">{formatAda(e.held)}</td>
                    <td className="text-right">{Number((e.held * 10_000n) / e.total) / 100}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {myBids.length > 0 && (
        <Section id="bids-title" title="Your bids">
          <table className="font-condensed num w-full text-body">
            <caption className="sr-only">Your bids, sealed, revealed, won and lost</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>Auction</th>
                <th scope="col" className={th}>Rate</th>
                <th scope="col" className={th}>Status</th>
                <th scope="col" className="text-right font-normal text-guilloche-light">Locked</th>
              </tr>
            </thead>
            <tbody>{myBids.map(bidRow)}</tbody>
          </table>
        </Section>
      )}

      {myCerts.length > 0 && (
        <Section id="certs-title" title="Your certificates">
          <ul className="font-condensed num flex flex-col text-body">
            {myCerts.map((c) => {
              const a = auctions.find((x) => x.loanId === c.datum.loanId);
              const p = a?.auction.datum.phase;
              const t = a?.auction.datum.terms;
              return (
                <li key={`${c.ref.txHash}#${c.ref.outputIndex}`} className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-guilloche/40 py-2">
                  <Link to={`/loan/${c.datum.loanId}`} className={LINK}>
                    {nameOf(auctions, c.datum.loanId)}
                  </Link>
                  <span>
                    {t ? formatAda(t.lot) : ""} lot{p?.kind === "Settled" ? ` at ${formatRate(p.rateBps)}` : ""}, coupon {c.step} of {t?.periods ?? "?"}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {myCoupons.length > 0 && (
        <Section id="coupons-title" title="Your coupons">
          <ul className="font-condensed num flex flex-col text-body">
            {myCoupons.map((c) => (
              <li key={c.loanId} className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-guilloche/40 py-2">
                <Link to={`/loan/${c.loanId}`} className={LINK}>
                  {nameOf(auctions, c.loanId)}
                </Link>
                <span>
                  {formatQty(c.qty)} {c.qty === 1n ? "coupon" : "coupons"} worth {formatAda(c.amount)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {borrowing.length > 0 && (
        <Section id="borrow-title" title="Loans you borrow">
          <ul className="font-condensed num flex flex-col text-body">
            {borrowing.map((a) => (
              <li key={a.loanId} className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-guilloche/40 py-2">
                <Link to={a.auction.datum.phase.kind === "Settled" ? `/loan/${a.loanId}` : `/auction/${a.loanId}`} className={LINK}>
                  {a.display?.name ?? `Treasury ${shortHash(a.loanId)}`}
                </Link>
                <span>
                  {formatAda(a.auction.datum.terms.lot)} lots, {a.auction.datum.phase.kind === "Settled" ? `${formatRate(a.auction.datum.phase.rateBps)} a year` : a.auction.datum.phase.kind.toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
