// Unit tests for the amount-due statement: damage-row normalisation and
// summaries, the prefilled texts (damage & repairs + payments received) and
// the PDF render (plain, with charged damage rows, client-replaces only).
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  normalizeDamageItems,
  summarizeDamage,
  damageItemLabel,
} = require("../../src/services/damage.service");
const { buildPaymentList } = require("../../src/services/amountDue");
const {
  buildAmountDueShareTexts,
  getPaymentMethodsLabel,
  getPaymentDetailLines,
  getPaymentNote,
} = require("../../src/services/shareTexts");
const {
  generateAmountDuePdfBuffer,
} = require("../../src/services/exports/amountDuePdf");
const {
  safeFileNamePart,
  amountDueFileName,
} = require("../../src/utils/fileName");

const customer = { code: "C-0007", name: "Magombo Church", area: "Blantyre" };

const baseSummary = {
  customer,
  asOf: "2026-12-02",
  amountDue: 38000,
  withoutDamage: 38000,
  total: 38000,
  charges: 38000,
  credits: 0,
  payments: 0,
  paymentList: [],
  damage: summarizeDamage([]),
  businessName: "TranpTech Chair Rentals",
  phone: "+265995049331",
  openBookings: [],
};

describe("normalizeDamageItems", () => {
  it("returns an empty list for garbage input", () => {
    expect(normalizeDamageItems()).toEqual([]);
    expect(normalizeDamageItems(null)).toEqual([]);
    expect(normalizeDamageItems("nope")).toEqual([]);
    expect(normalizeDamageItems([{}])).toEqual([]);
    expect(normalizeDamageItems([{ kind: "BOOM" }])).toEqual([]);
    expect(normalizeDamageItems([{ kind: "BROKEN", qty: 0 }])).toEqual([]);
    expect(normalizeDamageItems([{ kind: "BROKEN", qty: -3 }])).toEqual([]);
  });

  it("defaults the settlement by kind and maps legacy PAYS", () => {
    expect(
      normalizeDamageItems([{ kind: "BROKEN", qty: 4, unitPrice: 22000 }]),
    ).toEqual([
      {
        kind: "BROKEN",
        qty: 4,
        unitPrice: 22000,
        settlement: "PAYS_REPLACE",
        note: "",
      },
    ]);
    // Legacy PAYS payloads keep working: cracked → repair, broken → replacement.
    expect(
      normalizeDamageItems([
        { kind: "CRACKED", qty: 1, unitPrice: 5000, settlement: "PAYS" },
      ])[0].settlement,
    ).toBe("PAYS_REPAIR");
    expect(
      normalizeDamageItems([
        { kind: "BROKEN", qty: 1, unitPrice: 22000, settlement: "PAYS" },
      ])[0].settlement,
    ).toBe("PAYS_REPLACE");
    // The four current settlements pass through untouched.
    for (const settlement of [
      "PAYS_REPAIR",
      "PAYS_REPLACE",
      "REPLACES",
      "WAIVED",
    ]) {
      expect(
        normalizeDamageItems([
          { kind: "BROKEN", qty: 1, unitPrice: 1000, settlement },
        ])[0].settlement,
      ).toBe(settlement);
    }
  });

  it("keeps REPLACES, rounds prices and accepts numeric strings", () => {
    const [row] = normalizeDamageItems([
      {
        kind: "CRACKED",
        qty: "2",
        unitPrice: "5000.6",
        settlement: "REPLACES",
        note: "  cracked backs  ",
      },
    ]);
    expect(row).toEqual({
      kind: "CRACKED",
      qty: 2,
      unitPrice: 5001,
      settlement: "REPLACES",
      note: "cracked backs",
    });
  });

  it("echoes a real item id so an edit updates the same row", () => {
    const id = "653f00000000000000000001";
    const [row] = normalizeDamageItems([
      { _id: id, kind: "BROKEN", qty: 1, unitPrice: 1000 },
    ]);
    expect(row._id).toBe(id);
    // …but a malformed id starts a fresh row instead of crashing mongoose.
    const [bad] = normalizeDamageItems([
      { _id: "not-an-objectid", kind: "BROKEN", qty: 1, unitPrice: 1000 },
    ]);
    expect(bad._id).toBeUndefined();
  });
});

describe("summarizeDamage", () => {
  const assessments = [
    {
      bookingId: "b1",
      items: [
        { _id: "i1", kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
        { _id: "i2", kind: "CRACKED", qty: 2, unitPrice: 5000, settlement: "PAYS" },
        { _id: "i3", kind: "BROKEN", qty: 3, unitPrice: 22000, settlement: "REPLACES" },
      ],
    },
  ];

  it("sums only paying rows into the charge and tags booking codes", () => {
    const summary = summarizeDamage(assessments, { b1: "B-0002" });
    expect(summary.charge).toBe(4 * 22000 + 2 * 5000);
    expect(summary.total).toBe(summary.charge + 3 * 22000);
    expect(summary.rowCount).toBe(3);
    expect(summary.replaceQty).toBe(3);
    expect(summary.waivedQty).toBe(0);
    expect(summary.qtyByKind).toEqual({ BROKEN: 7, CRACKED: 2, LOST: 0 });
    // Legacy PAYS rows arrive resolved: broken → pays replacement,
    // cracked → pays repair.
    expect(summary.lines[0]).toMatchObject({
      bookingCode: "B-0002",
      kind: "BROKEN",
      qty: 4,
      unitPrice: 22000,
      settlement: "PAYS_REPLACE",
      amount: 88000,
      charge: 88000,
    });
    expect(summary.lines[1].settlement).toBe("PAYS_REPAIR");
    expect(summary.lines[2].charge).toBe(0);
  });

  it("counts waived rows as free and tracks waivedQty", () => {
    const summary = summarizeDamage([
      {
        bookingId: "b1",
        items: [
          { _id: "w1", kind: "BROKEN", qty: 2, unitPrice: 22000, settlement: "WAIVED" },
          { _id: "w2", kind: "CRACKED", qty: 1, unitPrice: 5000, settlement: "PAYS_REPAIR" },
          { _id: "w3", kind: "LOST", qty: 1, unitPrice: 30000, settlement: "PAYS_REPLACE" },
        ],
      },
    ]);
    expect(summary.charge).toBe(5000 + 30000);
    expect(summary.waivedQty).toBe(2);
    expect(summary.replaceQty).toBe(0);
    expect(summary.lines[0].charge).toBe(0);
    expect(summary.lines[0].amount).toBe(44000);
  });

  it("handles no assessments at all", () => {
    expect(summarizeDamage(null)).toMatchObject({
      lines: [],
      charge: 0,
      rowCount: 0,
    });
  });

  it("labels rows the way the statement reads them", () => {
    expect(damageItemLabel({ kind: "BROKEN", qty: 4 })).toBe("4 broken chairs");
    expect(damageItemLabel({ kind: "CRACKED", qty: 1 })).toBe("1 cracked chair");
    expect(damageItemLabel({ kind: "LOST", qty: 3 })).toBe("3 lost chairs");
  });
});

describe("buildPaymentList", () => {
  it("keeps confirmed payments newest first, drops void ones", () => {
    const list = buildPaymentList([
      { status: "CONFIRMED", paidDate: "2026-12-01", method: "CASH", amount: 10000 },
      { status: "VOID", paidDate: "2026-12-03", method: "CASH", amount: 99999 },
      { status: "CONFIRMED", paidDate: "2026-12-05", method: "AIRTEL_MONEY", amount: 50000, reference: "MP123" },
    ]);
    expect(list).toEqual([
      { paidDate: "2026-12-05", method: "Airtel Money", amount: 50000, reference: "MP123" },
      { paidDate: "2026-12-01", method: "Cash", amount: 10000, reference: "" },
    ]);
  });
});

describe("buildAmountDueShareTexts", () => {
  const args = {
    customer,
    amountDue: 38000,
    asOf: "2026-12-02",
    charges: 38000,
  };

  it("keeps the plain amount-due wording when there is no damage", () => {
    const texts = buildAmountDueShareTexts(args);
    expect(texts.message).toContain(
      "your amount due as of 2026-12-02 is MK 38,000",
    );
    expect(texts.message).not.toContain("broken");
    expect(texts.emailBody).not.toContain("Damage & repairs");
    expect(texts.emailBody).toContain("AMOUNT DUE:             MK 38,000");
  });

  it("quotes the payments received so far alongside the balance", () => {
    const texts = buildAmountDueShareTexts({
      ...args,
      payments: 15000,
      paymentList: [
        { paidDate: "2026-12-01", method: "Cash", amount: 15000, reference: "" },
      ],
    });
    expect(texts.message).toContain("Payments received so far: MK 15,000.");
    expect(texts.emailBody).toContain("Payments received:      MK 15,000");
    expect(texts.emailBody).toContain("2026-12-01 · Cash · MK 15,000");
  });

  it("breaks the charged damage down inside one total", () => {
    const damage = summarizeDamage(
      [
        {
          bookingId: "b1",
          items: [
            { _id: "i1", kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
            { _id: "i2", kind: "CRACKED", qty: 2, unitPrice: 5000, settlement: "PAYS" },
          ],
        },
      ],
      { b1: "B-0002" },
    );
    const texts = buildAmountDueShareTexts({
      ...args,
      amountDue: 38000 + damage.charge,
      total: 38000 + damage.charge,
      withoutDamage: 38000,
      damage,
    });
    expect(texts.message).toContain("your amount due as of 2026-12-02 is MK 136,000");
    expect(texts.message).toContain(
      "this includes MK 98,000 for 4 broken chairs (MK 88,000) and 2 cracked chairs (MK 10,000)",
    );
    expect(texts.emailBody).toContain("AMOUNT DUE:             MK 136,000");
    expect(texts.emailBody).toContain(
      "4 broken chairs: MK 88,000  (4 × MK 22,000)  [B-0002]",
    );
    expect(texts.emailBody).toContain(
      "2 cracked chairs (repair): MK 10,000  (2 × MK 5,000)  [B-0002]",
    );
    expect(texts.emailBody).toContain("Without damage & repairs: MK 38,000");
  });

  it("shows client-replaces rows as not charged", () => {
    const damage = summarizeDamage([
      {
        bookingId: "b1",
        items: [
          { _id: "i1", kind: "BROKEN", qty: 3, unitPrice: 4000, settlement: "REPLACES" },
        ],
      },
    ]);
    const texts = buildAmountDueShareTexts({
      ...args,
      total: 38000,
      damage,
    });
    expect(texts.message).toContain(
      "3 broken chairs to be replaced by you — not charged",
    );
    expect(texts.emailBody).toContain("replaced by the client — not charged");
  });
});

describe("payment helpers from settings", () => {
  const settings = {
    airtelMoney: { enabled: true, number: "0991 234 567", accountName: "TranpTech" },
    mpamba: { enabled: true, number: "0881 234 567", accountName: "" },
    cash: { enabled: true },
    banks: [
      { bankName: "NBS Bank", accountNumber: "1004567890", accountName: "TranpTech" },
      { bankName: "Standard Bank", accountNumber: "9100123456", accountName: "TranpTech" },
    ],
  };

  it("labels methods with numbers and every bank", () => {
    const label = getPaymentMethodsLabel(settings);
    expect(label).toContain("Airtel Money 0991 234 567");
    expect(label).toContain("Mpamba 0881 234 567");
    expect(label).toContain("Cash");
    expect(label).toContain("Bank transfer: NBS Bank 1004567890, Standard Bank 9100123456");
  });

  it("falls back to method names only when no settings are given", () => {
    // No banks configured yet → bank transfer is not advertised.
    expect(getPaymentMethodsLabel(undefined)).toBe("Airtel Money · Mpamba · Cash");
  });

  it("skips disabled methods", () => {
    const label = getPaymentMethodsLabel({
      ...settings,
      mpamba: { ...settings.mpamba, enabled: false },
      cash: { enabled: false },
      banks: [],
    });
    expect(label).toContain("Airtel Money");
    expect(label).not.toContain("Mpamba");
    expect(label).not.toContain("Cash");
    expect(label).not.toContain("Bank transfer");
  });

  it("emits one detail line per method and bank", () => {
    const lines = getPaymentDetailLines(settings);
    expect(lines).toEqual([
      "Airtel Money: 0991 234 567 — TranpTech",
      "Mpamba: 0881 234 567",
      "Cash",
      "NBS Bank: 1004567890 — TranpTech",
      "Standard Bank: 9100123456 — TranpTech",
    ]);
  });

  it("keeps the default note, honours a custom one and hides an empty one", () => {
    expect(getPaymentNote(undefined)).toBe("payment is required before chair pickup.");
    expect(getPaymentNote(" pay before collection ")).toBe(
      "pay before collection.",
    );
    expect(getPaymentNote("")).toBe("");
  });

  it("drops the pickup note from share texts when settings cleared it", () => {
    const texts = buildAmountDueShareTexts({
      customer,
      amountDue: 38000,
      asOf: "2026-12-02",
      charges: 38000,
      paymentMethods: settings,
      paymentNote: "",
    });
    expect(texts.message).toContain("Kindly settle by Airtel Money 0991 234 567");
    expect(texts.message).not.toContain("payment is required before chair pickup");
    expect(texts.emailBody).not.toContain("payment is required before chair pickup");
  });

  it("carries the note and numbers through the default share texts", () => {
    const texts = buildAmountDueShareTexts({
      customer,
      amountDue: 38000,
      asOf: "2026-12-02",
      charges: 38000,
      paymentMethods: settings,
    });
    expect(texts.message).toContain(
      "Kindly settle by Airtel Money 0991 234 567",
    );
    expect(texts.message).toContain("payment is required before chair pickup");
    expect(texts.emailBody).toContain("Pay by Airtel Money 0991 234 567");
  });
});

describe("Amount-due PDF", () => {
  it("renders a real PDF without damage rows", async () => {
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      damage: summarizeDamage([]),
      total: 38000,
    });
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
    // pdfkit compresses content streams, so assert on the Info dictionary
    // (uncompressed) — the title stays "Amount due" with no damage rows.
    expect(buffer.toString("latin1")).toContain("Amount due 2026-12-02");
    expect(buffer.toString("latin1")).not.toContain("Total due 2026-12-02");
  });

  it("renders a single-page PDF with charged damage rows and the total", async () => {
    const damage = summarizeDamage(
      [
        {
          bookingId: "b1",
          items: [
            { _id: "i1", kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
            { _id: "i2", kind: "CRACKED", qty: 2, unitPrice: 5000, settlement: "PAYS" },
          ],
        },
      ],
      { b1: "B-0002" },
    );
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      damage,
      amountDue: 38000 + damage.charge,
      withoutDamage: 38000,
      total: 38000 + damage.charge,
    });
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1")).toContain("Total due 2026-12-02");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("renders when the client replaces the chairs (charge = 0)", async () => {
    const damage = summarizeDamage([
      {
        bookingId: "b1",
        items: [
          { _id: "i1", kind: "BROKEN", qty: 3, unitPrice: 4000, settlement: "REPLACES" },
        ],
      },
    ]);
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      damage,
      total: 38000,
    });
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1")).toContain("Total due 2026-12-02");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("renders with a payments-received list", async () => {
    const buffer = await generateAmountDuePdfBuffer({
      ...baseSummary,
      payments: 70000,
      paymentList: [
        { paidDate: "2026-12-05", method: "Airtel Money", amount: 50000, reference: "MP1" },
        { paidDate: "2026-12-01", method: "Cash", amount: 20000, reference: "" },
      ],
      amountDue: 0,
      total: 0,
    });
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });
});

describe("download file names", () => {
  it("includes the customer name, code and as-of date", () => {
    expect(
      amountDueFileName(
        { name: "Moreen Chistonga", code: "C-0002" },
        "2026-12-14",
      ),
    ).toBe("AmountDue_Moreen_Chistonga_C-0002_2026-12-14.pdf");
  });

  it("keeps ASCII-only, single-underscore fragments", () => {
    expect(safeFileNamePart("Béatrice  Ng'ambi")).toBe("Beatrice_Ng_ambi");
    expect(safeFileNamePart("C-0002")).toBe("C-0002");
    expect(safeFileNamePart("  ---  ")).toBe("");
    expect(safeFileNamePart(null)).toBe("");
  });

  it("skips missing parts instead of doubling separators", () => {
    expect(amountDueFileName({ code: "C-0009" }, "2026-12-14")).toBe(
      "AmountDue_C-0009_2026-12-14.pdf",
    );
    expect(amountDueFileName(null, null)).toBe("AmountDue.pdf");
  });
});
