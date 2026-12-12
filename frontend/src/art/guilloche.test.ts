import { describe, expect, it } from "vitest";
import { ribbon, rosette } from "./guilloche";

const params = { cx: 100, cy: 100, rOuter: 80, rInner: 30, lobes: 9, lines: 24 };

describe("rosette", () => {
  it("rosette_is_deterministic_and_closed", () => {
    const a = rosette(params);
    const b = rosette({ ...params });
    expect(a).toEqual(b);
    expect(a).toHaveLength(24);
    for (const d of a) {
      expect(d.startsWith("M")).toBe(true);
      expect(d.endsWith("Z")).toBe(true);
    }
  });

  it("stays within the outer radius and changes with phase", () => {
    const nums = rosette(params).flatMap((d) => d.match(/-?\d+\.?\d*/g)!.map(Number));
    expect(Math.min(...nums)).toBeGreaterThanOrEqual(100 - 80 - 0.5);
    expect(Math.max(...nums)).toBeLessThanOrEqual(100 + 80 + 0.5);
    expect(rosette({ ...params, phase: 0.4 })).not.toEqual(rosette(params));
  });
});

describe("ribbon", () => {
  it("is deterministic and open", () => {
    const o = { length: 300, amp: 8, waves: 14, strands: 6 };
    expect(ribbon(o)).toEqual(ribbon({ ...o }));
    expect(ribbon(o)).toHaveLength(6);
    for (const d of ribbon(o)) expect(d.startsWith("M0")).toBe(true);
  });
});
