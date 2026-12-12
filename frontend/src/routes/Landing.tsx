import { Link } from "react-router-dom";

// The landing route stays light: no Mesh, no off-chain, no providers.
export default function Landing() {
  return (
    <main className="on-paper min-h-screen px-8 py-16">
      <h1 className="font-display text-display">Gilt</h1>
      <p className="mt-4 text-lead">Sealed-bid loans for Cardano treasuries.</p>
      <Link className="mt-8 inline-block rounded-control bg-ink px-4 py-2 text-paper" to="/auctions">
        Open the app
      </Link>
    </main>
  );
}
