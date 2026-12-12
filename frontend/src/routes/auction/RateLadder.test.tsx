import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { RateLadder } from "./RateLadder";

function Harness() {
  const [v, setV] = useState(500);
  return <RateLadder valueBps={v} tickBps={50} maxBps={2000} onChange={setV} />;
}

describe("RateLadder", () => {
  it("rate_ladder_clamps_to_tick_and_max", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole("textbox", { name: "Rate in basis points" });

    await user.clear(input);
    await user.type(input, "1237");
    await user.tab();
    expect(input).toHaveValue("1250");
    expect(screen.getByText("Rounded to the nearest 0.50% tick: 12.50%.")).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "2600");
    await user.tab();
    expect(input).toHaveValue("2000");
    expect(screen.getByText("This rate is above the 20.00% maximum. Pick 20.00% or lower.")).toBeInTheDocument();
    expect(screen.getByText("20.00%", { selector: "output" })).toBeInTheDocument();
  });

  it("quick rate chips set a tick multiple", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getAllByRole("button", { pressed: false })[0]);
    expect(Number((screen.getByRole("textbox") as HTMLInputElement).value) % 50).toBe(0);
  });
});
