import type { BuiltTx, TxWallet } from "@meshsdk/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { chainTime } from "pullpay-off-chain";

import {
  burnerWallet,
  enableWallet,
  explorerTx,
  initPullPay,
  needsProviderKey,
  NETWORK,
  pullpay,
  resetPullPay,
  saveProviderKey,
  signSubmitWait,
  type ProviderKey,
} from "./chain";

export type Account = { wallet: TxWallet; keyHash: string; address: string; name: string };
export type Toast = { id: number; kind: "pending" | "success" | "error"; title: string; detail?: string; tx?: string };

type Session = {
  ready: boolean;
  chainError: string | null;
  needsKey: boolean;
  setKey: (key: ProviderKey | null) => void;
  account: Account | null;
  connect: (id: string, name: string) => Promise<void>;
  disconnect: () => void;
  connectOpen: boolean;
  openConnect: (open: boolean) => void;
  toasts: Toast[];
  dismiss: (id: number) => void;
  /** Build, sign and submit a transaction with progress toasts; resolves to the tx hash. */
  submitTx: (title: string, build: () => Promise<BuiltTx>) => Promise<string | null>;
  /** Changes whenever a transaction confirms, so views can refetch. */
  revision: number;
};

const SessionContext = createContext<Session | null>(null);

/** A readable message from SDK, wallet and provider errors (axios-style bodies, possibly as JSON text). */
export function errorText(e: unknown): string {
  let value: unknown = e instanceof Error ? e.message : e;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return value as string;
    }
  }
  const body = value as { data?: { message?: string } | string; info?: string; message?: string };
  const data = typeof body?.data === "object" ? body.data?.message : body?.data;
  return data ?? body?.info ?? body?.message ?? JSON.stringify(value);
}

let toastId = 0;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);
  const [providerRevision, setProviderRevision] = useState(0);
  const needsKey = needsProviderKey();
  const [account, setAccount] = useState<Account | null>(null);
  const [connectOpen, openConnect] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (needsProviderKey()) return;
    initPullPay()
      .then(async (c) => {
        await chainTime(c.provider);
        setChainError(null);
        setReady(true);
      })
      .catch((e) => {
        resetPullPay();
        setChainError(`Cannot reach ${NETWORK}: ${errorText(e)}`);
      });
  }, [providerRevision]);

  const setKey = useCallback((key: ProviderKey | null) => {
    saveProviderKey(key);
    resetPullPay();
    setReady(false);
    setChainError(null);
    setAccount(null);
    setProviderRevision((r) => r + 1);
  }, []);

  const connect = useCallback(async (id: string, name: string) => {
    const wallet = id === "burner" ? await burnerWallet() : await enableWallet(id);
    const { keyHash, address } = await pullpay().keyHashOf(wallet);
    setAccount({ wallet, keyHash, address, name });
    openConnect(false);
  }, []);

  const push = (t: Omit<Toast, "id">) => {
    const id = ++toastId;
    setToasts((all) => [...all, { ...t, id }]);
    return id;
  };
  const update = (id: number, t: Partial<Toast>) => setToasts((all) => all.map((x) => (x.id === id ? { ...x, ...t } : x)));
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((x) => x.id !== id)), []);

  const submitTx = useCallback(async (title: string, build: () => Promise<BuiltTx>) => {
    const id = push({ kind: "pending", title, detail: "Preparing the transaction…" });
    try {
      const built = await build();
      const tx = await signSubmitWait(built, (detail) => update(id, { detail }));
      update(id, { kind: "success", detail: "Confirmed on-chain", tx });
      setRevision((r) => r + 1);
      setTimeout(() => dismiss(id), 8000);
      return tx;
    } catch (e) {
      update(id, { kind: "error", detail: errorText(e) });
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SessionContext.Provider
      value={{
        ready,
        chainError,
        needsKey,
        setKey,
        account,
        connect,
        disconnect: () => setAccount(null),
        connectOpen,
        openConnect,
        toasts,
        dismiss,
        submitTx,
        revision,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

export { explorerTx };
