import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import type { AppEnv } from "../lib/env";
import { AppLoader } from "../components/Loader";
import HomePage from "../routes/home/HomePage";

// Everything under the app layout (providers, shell, Mesh when live) is a lazy
// chunk, so `/` ships none of it.
const AppLayout = lazy(() => import("./AppLayout"));
const Empty = lazy(() => import("../routes/Empty"));
const AuctionsPage = lazy(() => import("../routes/auctions/AuctionsPage"));
const AuctionPage = lazy(() => import("../routes/auction/AuctionPage"));
const BorrowPage = lazy(() => import("../routes/borrow/BorrowPage"));
const LoanPage = lazy(() => import("../routes/loan/LoanPage"));
const PortfolioPage = lazy(() => import("../routes/portfolio/PortfolioPage"));
const DevStage = import.meta.env.DEV ? lazy(() => import("../routes/DevStage")) : null;

const Page = ({ title }: { title: string }) => <Empty title={title} />;

export function App({ env }: { env?: AppEnv }) {
  return (
    <Suspense fallback={<AppLoader label="Loading Gilt" />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        {DevStage && <Route path="/dev/stage" element={<DevStage />} />}
        <Route element={<AppLayout env={env} />}>
          <Route path="/auctions" element={<AuctionsPage />} />
          <Route path="/auction/:loanId" element={<AuctionPage />} />
          <Route path="/borrow" element={<BorrowPage />} />
          <Route path="/loan/:loanId" element={<LoanPage />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="*" element={<Page title="Page not found" />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
