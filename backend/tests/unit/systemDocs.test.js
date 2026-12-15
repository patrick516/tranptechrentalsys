// Regression tests for TranpTech Systems document PDFs (quotation, invoice,
// receipt). The render used to crash with "Cannot read properties of
// undefined (reading 'valueOf')" because newDoc() received `Author` while
// destructuring `author`, leaving info.Author undefined for pdfkit's file-ID
// hash — so every generation 500'd in production.
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  generateSystemQuotationPdf,
  generateSystemInvoicePdf,
  generateSystemReceiptPdf,
} = require("../../src/services/exports/systemDocsPdf");
const { appreciationFor } = require("../../src/services/systems/appreciation");

const client = {
  code: "SC-0001",
  name: "DD Investment",
  phone: "+265991234567",
  location: "Blantyre",
};

const job = {
  code: "JOB-0001",
  title: "CCTV installation",
  status: "IN_PROGRESS",
  quotedAmount: 150000,
  description: "Supply and install 4 cameras with NVR.",
};

const payment = {
  amount: 100000,
  method: "CASH",
  paidDate: "2026-12-15",
  receiptNo: "RCT-0001",
  reference: "",
};

async function expectPdf(buffer) {
  expect(Buffer.isBuffer(buffer)).toBe(true);
  expect(buffer.length).toBeGreaterThan(1000);
  expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
  expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
}

describe("Systems quotation PDF", () => {
  it("renders a real PDF buffer", async () => {
    const buffer = await generateSystemQuotationPdf({
      quotationNo: "QT-0001",
      job,
      client,
      settings: {},
    });
    await expectPdf(buffer);
    expect(buffer.toString("latin1")).toContain("QT-0001");
  });
});

describe("Systems invoice PDF", () => {
  it("renders a real PDF buffer with charged/paid/balance", async () => {
    const buffer = await generateSystemInvoicePdf({
      invoiceNo: "INV-S-0001",
      job,
      client,
      payments: [payment],
      balance: 50000,
      settings: {},
    });
    await expectPdf(buffer);
    expect(buffer.toString("latin1")).toContain("INV-S-0001");
  });

  it("renders with no payments recorded yet", async () => {
    const buffer = await generateSystemInvoicePdf({
      invoiceNo: "INV-S-0002",
      job,
      client,
      payments: [],
      balance: 150000,
      settings: {},
    });
    await expectPdf(buffer);
  });
});

describe("Systems receipt PDF", () => {
  it("renders a real PDF buffer with appreciation", async () => {
    const appreciation = appreciationFor({ charged: 150000, paid: 100000 });
    const buffer = await generateSystemReceiptPdf({
      receiptNo: "RCT-0001",
      payment,
      job,
      client,
      balance: 50000,
      appreciation,
      settings: {},
    });
    await expectPdf(buffer);
    expect(buffer.toString("latin1")).toContain("RCT-0001");
  });

  it("renders a fully settled receipt", async () => {
    const appreciation = appreciationFor({ charged: 150000, paid: 150000 });
    const buffer = await generateSystemReceiptPdf({
      receiptNo: "RCT-0002",
      payment: { ...payment, amount: 50000 },
      job,
      client,
      balance: 0,
      appreciation,
      settings: {},
    });
    await expectPdf(buffer);
  });
});
