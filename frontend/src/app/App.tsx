import { lazy, Suspense } from "react";
import { Route, Routes, useParams } from "react-router-dom";
import type { AppEnv } from "../lib/env";
import Landing from "../routes/Landing";

// Everything under the app layout (providers, shell, Mesh when live) is a lazy
// chunk, so `/` ships none of it.
const AppLayout = lazy(() => import("./AppLayout"));
const Empty = lazy(() => import("../routes/Empty"));
const AuctionPage = lazy(() => import("../routes/auction/AuctionPage"));
const BorrowPage = lazy(() => import("../routes/borrow/BorrowPage"));
const DevStage = import.meta.env.DEV ? lazy(() => import("../routes/DevStage")) : null;

const Page = ({ title }: { title: string }) => <Empty title={title} />;
const LoanPage = () => <Page title={`Loan ${useParams().loanId?.slice(0, 8) ?? ""}`} />;

export function App({ env }: { env?: AppEnv }) {
  return (
    <Suspense fallback={<p role="status" className="p-6">Loading.</p>}>
      <Routes>
        <Route path="/" element={<Landing />} />
        {DevStage && <Route path="/dev/stage" element={<DevStage />} />}
        <Route element={<AppLayout env={env} />}>
          <Route path="/auctions" element={<Page title="Auctions" />} />
          <Route path="/auction/:loanId" element={<AuctionPage />} />
          <Route path="/borrow" element={<BorrowPage />} />
          <Route path="/loan/:loanId" element={<LoanPage />} />
          <Route path="/portfolio" element={<Page title="Portfolio" />} />
          <Route path="*" element={<Page title="Page not found" />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
