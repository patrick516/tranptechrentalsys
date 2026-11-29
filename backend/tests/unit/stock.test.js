// Pure stock maths: fleet totals and purchase-cost tracking.
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { calcTotalOwned, calcTotalCost } = require("../../src/services/stock");

describe("stock totals", () => {
  it("sums additive and subtractive movements", () => {
    const movements = [
      { type: "PURCHASE", qty: 50 },
      { type: "FOUND", qty: 5 },
      { type: "LOST", qty: 3 },
      { type: "DAMAGED", qty: 2 },
      { type: "REPAIRED", qty: 1 },
      { type: "WRITE_OFF", qty: 4 },
    ];
    expect(calcTotalOwned(movements)).toBe(47);
  });

  it("never goes below zero", () => {
    expect(calcTotalOwned([{ type: "LOST", qty: 10 }])).toBe(0);
  });

  it("totals purchase cost as qty x costPerChair", () => {
    const movements = [
      { type: "PURCHASE", qty: 50, costPerChair: 3500 },
      { type: "PURCHASE", qty: 20, costPerChair: 4000 },
      { type: "FOUND", qty: 5 },
      { type: "LOST", qty: 3 },
      { type: "PURCHASE", qty: 10 }, // no cost recorded yet
    ];
    const { totalCost, purchasedQty } = calcTotalCost(movements);
    expect(totalCost).toBe(50 * 3500 + 20 * 4000);
    expect(purchasedQty).toBe(80);
  });

  it("returns zero when no costs are recorded", () => {
    expect(calcTotalCost([{ type: "PURCHASE", qty: 100 }])).toEqual({
      totalCost: 0,
      purchasedQty: 100,
    });
  });
});
