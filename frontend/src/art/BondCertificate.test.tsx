import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BondCertificate } from "./BondCertificate";

const terms = { loanId: "a1f3c0de11223344556677889900aabbccddeeff00112233445566ff9c02", treasury: "Northgate treasury", lot: 100_000_000n, rateBps: 800, periods: 3, start: Date.UTC(2026, 11, 12), step: 2, holder: "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp" };

describe("BondCertificate", () => {
  it("certificate_renders_terms_with_tabular_figures", () => {
    render(<BondCertificate {...terms} />);
    expect(screen.getByTestId("term-rate")).toHaveTextContent("8.00%");
    expect(screen.getByTestId("term-lot")).toHaveTextContent("₳ 100");
    expect(screen.getByTestId("term-step")).toHaveTextContent("2 of 3");
    expect(screen.getByTestId("term-issued")).toHaveTextContent("12 Dec 2026");
    for (const id of ["term-rate", "term-lot", "term-step"]) expect(screen.getByTestId(id).className).toMatch(/tabular-nums/);
    expect(screen.getByText("a1f3…9c02")).toBeInTheDocument();
    expect(screen.queryByText(/specimen/i)).toBeNull();
  });

  it("marks a specimen", () => {
    render(<BondCertificate {...terms} specimen />);
    expect(screen.getAllByText(/specimen/i).length).toBeGreaterThan(0);
  });
});
