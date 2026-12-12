// CIP-30 wallet state for the shell. No Mesh import: the connection only needs
// `window.cardano`. Routes that build transactions wrap the enabled API with
// `walletFromBrowser` (gilt-off-chain/browser) inside their own lazy chunk.

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

export interface Cip30Api {
  getNetworkId(): Promise<number>;
  getBalance(): Promise<string>;
  getRewardAddresses?(): Promise<string[]>;
  getChangeAddress?(): Promise<string>;
}

export type WalletState =
  | { status: "disconnected"; error?: string }
  | { status: "connecting" }
  | { status: "connected"; name: string; networkId: number; api?: Cip30Api; balanceHex?: string; rewardAddress?: string; changeAddress?: string };

export type WalletValue = WalletState & { connect: (name: string) => Promise<void>; disconnect: () => void };

const disconnected: WalletValue = { status: "disconnected", connect: async () => {}, disconnect: () => {} };
export const WalletContext = createContext<WalletValue>(disconnected);
export const useWallet = () => useContext(WalletContext);

interface InjectedWallet {
  name: string;
  icon?: string;
  enable(): Promise<Cip30Api>;
}

/** The CIP-30 wallets the page can see. */
export function installedWallets(): { id: string; name: string }[] {
  const c = (globalThis as unknown as { cardano?: Record<string, InjectedWallet> }).cardano;
  if (!c) return [];
  return Object.entries(c)
    .filter(([, w]) => w && typeof w.enable === "function")
    .map(([id, w]) => ({ id, name: w.name ?? id }));
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WalletState>({ status: "disconnected" });

  const connect = useCallback(async (id: string) => {
    const injected = (globalThis as unknown as { cardano?: Record<string, InjectedWallet> }).cardano?.[id];
    if (!injected) {
      setState({ status: "disconnected", error: "That wallet is not installed in this browser." });
      return;
    }
    setState({ status: "connecting" });
    try {
      const api = await injected.enable();
      const [networkId, balanceHex, rewards, change] = await Promise.all([api.getNetworkId(), api.getBalance(), api.getRewardAddresses?.() ?? Promise.resolve([]), api.getChangeAddress?.().catch(() => undefined) ?? Promise.resolve(undefined)]);
      setState({ status: "connected", name: id, networkId, api, balanceHex, ...(rewards[0] ? { rewardAddress: rewards[0] } : {}), ...(change ? { changeAddress: change } : {}) });
    } catch (e) {
      setState({ status: "disconnected", error: e instanceof Error && /declin|reject|refus/i.test(e.message) ? "You declined the connection. Connect again to continue." : "The wallet did not connect. Unlock it and try again." });
    }
  }, []);

  const value = useMemo<WalletValue>(() => ({ ...state, connect, disconnect: () => setState({ status: "disconnected" }) }), [state, connect]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

/** Whether actions may build: a wallet on preprod (network id 0). */
export function useActionGate(): { allowed: boolean; reason?: string } {
  const w = useWallet();
  if (w.status !== "connected") return { allowed: false, reason: "Connect a preprod wallet" };
  if (w.networkId !== 0) return { allowed: false, reason: "Switch your wallet to preprod" };
  return { allowed: true };
}
