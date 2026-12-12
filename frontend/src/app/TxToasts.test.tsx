import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { confirmTx } from "../lib/confirm";
import { TxToasts, type TxRun, useTx } from "./TxToasts";

const HASH = "a1f3b2c4d5e6f7089a1b2c3d4e5f60789c02";
const label = { doing: "Committing 2 bids", done: "2 bids committed" };

function Button({ run }: { run: TxRun }) {
  const tx = useTx();
  return <button onClick={() => void tx(label, run)}>go</button>;
}

describe("TxToasts", () => {
  it("tx_toast_names_action_consistently", async () => {
    let signed!: () => void;
    let submit!: (v: { txHash: string }) => void;
    let onChain = false;
    const run: TxRun = (stage) =>
      new Promise((resolve) => {
        signed = stage.signing;
        submit = resolve;
      });
    render(
      <TxToasts confirm={async () => onChain} pollMs={10}>
        <Button run={run} />
      </TxToasts>,
    );
    await userEvent.click(screen.getByText("go"));
    expect(await screen.findByText("Committing 2 bids")).toBeInTheDocument();
    expect(screen.getByText("Building the transaction.")).toBeInTheDocument();
    signed();
    expect(await screen.findByText(/Waiting for your signature/)).toBeInTheDocument();
    submit({ txHash: HASH });
    expect(await screen.findByText(/Submitted\. Waiting/)).toBeInTheDocument();
    expect(screen.getByText("Committing 2 bids")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /a1f3…9c02/ })).toHaveAttribute("href", `https://preprod.cardanoscan.io/transaction/${HASH}`);
    onChain = true;
    expect(await screen.findByText("2 bids committed")).toBeInTheDocument();
    expect(screen.getByText("Confirmed on chain.")).toBeInTheDocument();
    expect(screen.queryByText("Committing 2 bids")).not.toBeInTheDocument();
  });

  it("failure shows the mapped reason and keeps the action name", async () => {
    render(
      <TxToasts>
        <Button run={() => Promise.reject(new Error("User declined to sign the transaction"))} />
      </TxToasts>,
    );
    await userEvent.click(screen.getByText("go"));
    await waitFor(() => expect(screen.getByText(/Committing 2 bids failed/)).toBeInTheDocument());
    expect(screen.getByText(/You declined the signature/)).toBeInTheDocument();
    expect(screen.queryByText("2 bids committed")).not.toBeInTheDocument();
  });

  it("confirmTx reads Koios tx_status confirmations", async () => {
    const f = (async () => new Response(JSON.stringify([{ num_confirmations: 2 }]))) as typeof fetch;
    expect(await confirmTx({ network: "preprod", koiosUrl: "https://k/api/v1" }, f)(HASH)).toBe(true);
    const none = (async () => new Response(JSON.stringify([{ num_confirmations: null }]))) as typeof fetch;
    expect(await confirmTx({ network: "preprod", koiosUrl: "https://k/api/v1" }, none)(HASH)).toBe(false);
  });
});
