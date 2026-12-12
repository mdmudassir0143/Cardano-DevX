import { GuillocheRule } from "./Band";
import { BondCertificate } from "../../art/BondCertificate";
import { type HomeLoan } from "./model";

const HOLDER = "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";

export function Specimen({ loan }: { loan: HomeLoan | undefined }) {
  const p = loan?.auction.datum.phase;
  const t = loan?.auction.datum.terms;
  const cleared = p?.kind === "Settled" ? p : null;
  return (
    <section aria-labelledby="specimen-title" className="bg-paper text-ink">
      <GuillocheRule />
      <div className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 sm:py-20">
      <h2 id="specimen-title" className="text-center text-h1 font-semibold sm:text-display">
        What a lender holds
      </h2>
      <p className="mx-auto mt-3 max-w-[56ch] text-center text-body text-ink">Each winning lot becomes a bond certificate. It carries the loan terms and pays a coupon every period until the loan is repaid.</p>
      <div className="mx-auto mt-8 max-w-[720px]">
        <BondCertificate
          specimen
          loanId={loan?.loanId ?? "a1f3c0de11223344556677889900aabbccddeeff00112233445566ff9c02"}
          treasury={loan?.display?.name ?? "Northgate treasury"}
          lot={t?.lot ?? 100_000_000_000n}
          rateBps={cleared?.rateBps ?? 800}
          periods={t?.periods ?? 6}
          start={cleared?.loanStart ?? Date.UTC(2026, 11, 12)}
          step={2}
          holder={HOLDER}
        />
      </div>
      </div>
    </section>
  );
}
