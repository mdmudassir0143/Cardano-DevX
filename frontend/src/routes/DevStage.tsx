import { useSearchParams } from "react-router-dom";
import { BondCertificate } from "../art/BondCertificate";
import { ClearingStage, type ClearingInput } from "../art/ClearingStage";

// Dev-only: the clearing stage and certificate on paper, for review and screenshots.
const cleared: ClearingInput = { histogram: [[500, 1], [650, 1], [800, 3], [950, 2], [1100, 1], [1250, 1]], targetLots: 4, minFillLots: 3 };
const failed: ClearingInput = { histogram: [[650, 1], [900, 2]], targetLots: 8, minFillLots: 5 };

export default function DevStage() {
  const [q] = useSearchParams();
  const play = (q.get("play") ?? "once") as "once" | "loop" | "static";
  return (
    <main className="on-paper min-h-screen bg-paper px-5 py-10 text-ink sm:px-12">
      <h1 className="font-display text-h1">Clearing stage</h1>
      <div className="mx-auto mt-8 grid max-w-[1200px] gap-12 lg:grid-cols-[1fr_1fr]">
        <ClearingStage input={cleared} play={play} label="Example auction a1f3 cleared 8.00%" />
        <ClearingStage input={failed} play={play} label="Example auction 77c0 failed to fill" />
      </div>
      <div className="mx-auto mt-16 max-w-[720px]">
        <BondCertificate
          specimen
          loanId="a1f3c0de11223344556677889900aabbccddeeff00112233445566ff9c02"
          treasury="Northgate treasury"
          lot={100_000_000n}
          rateBps={800}
          periods={3}
          start={Date.UTC(2026, 11, 12)}
          step={2}
          holder="addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp"
        />
      </div>
    </main>
  );
}
