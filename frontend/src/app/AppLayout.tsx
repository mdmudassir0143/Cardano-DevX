import type { AppEnv } from "../lib/env";
import { QueryProvider } from "../lib/query-context";
import { WalletProvider } from "../lib/wallet-context";
import { Shell } from "./Shell";
import { TxToasts } from "./TxToasts";

export default function AppLayout({ env }: { env?: AppEnv }) {
  return (
    <QueryProvider env={env}>
      <WalletProvider>
        <TxToasts>
          <Shell />
        </TxToasts>
      </WalletProvider>
    </QueryProvider>
  );
}
