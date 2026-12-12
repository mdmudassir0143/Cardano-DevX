import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TxToasts, useTx } from "./TxToasts";

function Button({ run, label }: { run: () => Promise<{ txHex: string }>; label: { doing: string; done: string } }) {
  const tx = useTx();
  return <button onClick={() => void tx(label, run)}>go</button>;
}

describe("TxToasts", () => {
  it("tx_toast_names_action_consistently", async () => {
    let release!: (v: { txHex: string }) => void;
    const run = () => new Promise<{ txHex: string }>((r) => (release = r));
    render(
      <TxToasts>
        <Button label={{ doing: "Committing 2 bids", done: "2 bids committed" }} run={run} />
      </TxToasts>,
    );
    await userEvent.click(screen.getByText("go"));
    expect(await screen.findByText("Committing 2 bids")).toBeInTheDocument();
    expect(screen.queryByText("2 bids committed")).not.toBeInTheDocument();
    release({ txHex: "a1f3b2c4d5e6f7089a1b2c3d4e5f60789c02" });
    expect(await screen.findByText("2 bids committed")).toBeInTheDocument();
    expect(screen.queryByText("Committing 2 bids")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /a1f3…9c02/ })).toHaveAttribute("href", expect.stringContaining("a1f3b2c4d5e6f7089a1b2c3d4e5f60789c02"));
  });

  it("failure shows the mapped reason and keeps the action name", async () => {
    const run = () => Promise.reject(new Error("User declined to sign the transaction"));
    render(
      <TxToasts>
        <Button label={{ doing: "Committing 2 bids", done: "2 bids committed" }} run={run} />
      </TxToasts>,
    );
    await userEvent.click(screen.getByText("go"));
    await waitFor(() => expect(screen.getByText(/Committing 2 bids failed/)).toBeInTheDocument());
    expect(screen.getByText(/You declined the signature/)).toBeInTheDocument();
    expect(screen.queryByText("2 bids committed")).not.toBeInTheDocument();
  });
});
