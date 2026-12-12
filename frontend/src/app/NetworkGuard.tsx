import type { ReactNode } from "react";
import { useActionGate } from "../lib/wallet-context";

/**
 * Wraps anything that builds a transaction. Without a wallet on preprod the
 * children are not rendered, and the reason is shown instead.
 */
export function NetworkGuard({ children }: { children: ReactNode }) {
  const gate = useActionGate();
  if (gate.allowed) return <>{children}</>;
  return (
    <p role="status" className="print-edge rounded-paper px-3 py-2 text-body text-paper">
      {gate.reason}
    </p>
  );
}
