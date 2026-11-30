// Agreed ("member pricing") money split inside the period summary.
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { getSummary } = require("../../src/services/reportStats");

function buildFacts() {
  const church = {
    _id: "c1",
    code: "C-0010",
    name: "Sunday Church",
    flatPricing: true,
    createdAt: new Date("2026-01-01T08:00:00Z"),
  };
  const school = {
    _id: "c2",
    code: "C-0011",
    name: "Madulira School",
    flatPricing: false,
    createdAt: new Date("2026-01-01T08:00:00Z"),
  };

  const agreedBooking = {
    _id: "b1",
    code: "B-0001",
    customerId: "c1",
    status: "OUT",
    startDate: "2026-11-29",
    endDate: "2026-11-29",
    qty: 80,
    qtyOut: 80,
    flatPricePerDay: 15000,
    createdAt: new Date("2026-11-29T07:00:00Z"),
  };
  const standardBooking = {
    _id: "b2",
    code: "B-0002",
    customerId: "c2",
    status: "OUT",
    startDate: "2026-11-28",
    endDate: "2026-11-30",
    qty: 40,
    qtyOut: 40,
    flatPricePerDay: null,
    createdAt: new Date("2026-11-28T07:00:00Z"),
  };

  const entries = [
    {
      _id: "e1",
      bookingId: "b1",
      customerId: "c1",
      type: "HIRE",
      date: "2026-11-29",
      amount: 15000,
      voidedAt: null,
    },
    {
      _id: "e2",
      bookingId: "b2",
      customerId: "c2",
      type: "HIRE",
      date: "2026-11-29",
      amount: 32000,
      voidedAt: null,
    },
    // Out of range: must not count toward the period figures.
    {
      _id: "e3",
      bookingId: "b1",
      customerId: "c1",
      type: "HIRE",
      date: "2026-10-15",
      amount: 9999,
      voidedAt: null,
    },
  ];

  const payments = [
    {
      _id: "p1",
      customerId: "c1",
      bookingId: null,
      amount: 15000,
      paidDate: "2026-11-29",
      status: "CONFIRMED",
    },
    {
      _id: "p2",
      customerId: "c2",
      bookingId: null,
      amount: 10000,
      paidDate: "2026-11-29",
      status: "CONFIRMED",
    },
    // Note: voided payments are excluded earlier by loadFacts (status filter),
    // so this fixture only carries confirmed ones.
  ];

  const entriesByBooking = new Map();
  for (const e of entries) {
    const k = String(e.bookingId);
    if (!entriesByBooking.has(k)) entriesByBooking.set(k, []);
    entriesByBooking.get(k).push(e);
  }

  return {
    bookings: [agreedBooking, standardBooking],
    customers: [church, school],
    customersById: new Map([
      ["c1", church],
      ["c2", school],
    ]),
    entries,
    payments,
    movements: [],
    entriesByBooking,
    entriesByCustomer: new Map(),
    paymentsByCustomer: new Map(),
  };
}

describe("summary agreed-deal split", () => {
  const summary = getSummary({ from: "2026-11-01", to: "2026-11-30" }, buildFacts());

  it("splits charges and payments by member-pricing customer", () => {
    expect(summary.charges).toBe(47000);
    expect(summary.payments).toBe(25000);
    expect(summary.agreed.charges).toBe(15000);
    expect(summary.agreed.payments).toBe(15000);
    expect(summary.agreed.customerCount).toBe(1);
  });

  it("computes all-time agreed outstanding (charges minus payments)", () => {
    // 15000 (in range) + 9999 (October) − 15000 paid = 9999; voided payment ignored.
    expect(summary.agreed.outstanding).toBe(9999);
  });

  it("lists recent agreed bookings with agreed price and charged total", () => {
    expect(summary.agreed.recentBookings).toHaveLength(1);
    const row = summary.agreed.recentBookings[0];
    expect(row.code).toBe("B-0001");
    expect(row.customerName).toBe("Sunday Church");
    expect(row.qty).toBe(80);
    expect(row.flatPricePerDay).toBe(15000);
    expect(row.charged).toBe(24999); // both agreed entries, all time
    expect(row.customerBalance).toBe(9999);
  });
});
