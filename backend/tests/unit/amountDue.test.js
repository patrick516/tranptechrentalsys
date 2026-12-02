// Unit tests for the amount-due statement's manual broken-chairs logic:
// normalization, the "client pays vs client replaces" maths, the prefilled
// texts, and the PDF render (with and without the broken-chairs section).
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { normalizeBroken } = require("../../src/services/amountDue");
const { buildAmountDueShareTexts } = require("../../src/services/shareTexts");
const {
  generateAmountDuePdfBuffer,
} = require("../../src/services/exports/amountDuePdf");

const customer = { code: "C-0007", name: "Magombo Church", area: "Blantyre" };

const baseSummary = {
  customer,
  asOf: "2026-12-02",
  amountDue: 38000,
  charges: 38000,
  credits: 0,
  payments: 0,
  businessName: "TranpTech Chair Rentals",
  phone: "+265995049331",
  openBookings: [],
};

describe("normalizeBroken", () => {
  it("returns null when no broken chairs are given", () => {
    expect(normalizeBroken()).toBeNull();
    expect(normalizeBroken({})).toBeNull();
    expect(normalizeBroken({ brokenQty: 0 })).toBeNull();
    expect(normalizeBroken({ brokenQty: -3 })).toBeNull();
  });

  it("charges qty × price when the client pays (default settlement)", () => {
    const broken = normalizeBroken({ brokenQty: 3, brokenPrice: 4000 });
    expect(broken).toEqual({
      qty: 3,
      pricePerChair: 4000,
      settlement: "PAYS",
      amount: 12000,
      charge: 12000,
    });
  });

  it("drops the whole amount when the client replaces the chairs", () => {
    const broken = normalizeBroken({
      brokenQty: 3,
      brokenPrice: 4000,
      settlement: "REPLACES",
    });
    expect(broken.amount).toBe(12000);
    expect(broken.charge).toBe(0);
    expect(broken.settlement).toBe("REPLACES");
  });

  it("accepts numeric strings from query params and rounds the price", () => {
    const broken = normalizeBroken({
      brokenQty: "2",
      brokenPrice: "4500.6",
      settlement: "PAYS",
    });
    expect(broken.qty).toBe(2);
    expect(broken.pricePerChair).toBe(4501);
    expect(broken.charge).toBe(9002);
  });
});

describe("buildAmountDueShareTexts", () => {
  const args = {
    customer,
    amountDue: 38000,
    asOf: "2026-12-02",
    charges: 38000,
  };

  it("keeps the plain amount-due wording when no broken chairs are included", () => {
    const texts = buildAmountDueShareTexts(args);
    expect(texts.message).toContain(
      "your amount due as of 2026-12-02 is MK 38,000",
    );
    expect(texts.message).not.toContain("broken");
    expect(texts.emailBody).not.toContain("TOTAL DUE");
    expect(texts.emailBody).toContain("AMOUNT DUE:             MK 38,000");
  });

  it("quotes the combined total when the client pays for broken chairs", () => {
    const broken = normalizeBroken({ brokenQty: 3, brokenPrice: 4000 });
    const texts = buildAmountDueShareTexts({
      ...args,
      total: 38000 + broken.charge,
      broken,
    });
    expect(texts.message).toContain(
      "your amount due as of 2026-12-02 is MK 38,000 without broken chairs, or MK 50,000 with 3 broken chairs included (3 × MK 4,000 = MK 12,000)",
    );
    expect(texts.emailBody).toContain("AMOUNT DUE:             MK 38,000");
    expect(texts.emailBody).toContain(
      "Broken chairs (3): MK 12,000  (3 × MK 4,000)",
    );
    expect(texts.emailBody).toContain("TOTAL WITH BROKEN CHAIRS: MK 50,000");
  });

  it("shows the chairs as not charged when the client replaces them", () => {
    const broken = normalizeBroken({
      brokenQty: 3,
      brokenPrice: 4000,
      settlement: "REPLACES",
    });
    const texts = buildAmountDueShareTexts({
      ...args,
      total: 38000 + broken.charge,
      broken,
    });
    expect(texts.message).toContain(
      "your amount due as of 2026-12-02 is MK 38,000",
    );
    expect(texts.message).toContain(
      "3 broken chairs to be replaced by you — not charged",
    );
    expect(texts.emailBody).toContain("replaced by the client — not charged");
    expect(texts.emailBody).toContain("TOTAL DUE:              MK 38,000");
  });
});

describe("Amount-due PDF", () => {
  it("renders a real PDF without broken chairs", async () => {
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      broken: null,
      total: 38000,
    });
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
    // pdfkit compresses content streams, so assert on the Info dictionary
    // (uncompressed) — the title stays "Amount due" without broken chairs.
    expect(buffer.toString("latin1")).toContain("Amount due 2026-12-02");
    expect(buffer.toString("latin1")).not.toContain("Total due 2026-12-02");
  });

  it("renders a single-page PDF with the broken-chairs section and total", async () => {
    const broken = normalizeBroken({ brokenQty: 3, brokenPrice: 4000 });
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      broken,
      total: 38000 + broken.charge,
    });
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1")).toContain("Total due 2026-12-02");
  });

  it("renders when the client replaces the chairs (charge = 0)", async () => {
    const broken = normalizeBroken({
      brokenQty: 3,
      brokenPrice: 4000,
      settlement: "REPLACES",
    });
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      broken,
      total: 38000,
    });
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });
});
