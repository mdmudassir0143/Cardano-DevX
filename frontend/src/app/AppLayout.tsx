import { useMemo } from "react";
import { confirmTx } from "../lib/confirm";
import { type AppEnv, readEnv } from "../lib/env";
import { QueryProvider } from "../lib/query-context";
import { WalletProvider } from "../lib/wallet-context";
import { Shell } from "./Shell";
import { TxToasts } from "./TxToasts";

export default function AppLayout({ env }: { env?: AppEnv }) {
  const confirm = useMemo(() => confirmTx(env ?? readEnv()), [env]);
  return (
    <QueryProvider env={env}>
      <WalletProvider>
        <TxToasts confirm={confirm}>
          <Shell />
        </TxToasts>
      </WalletProvider>
    </QueryProvider>
  );
}
