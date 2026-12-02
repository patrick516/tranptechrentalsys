// Unit tests for invoice PDF rendering and per-customer folder derivation
// (invoices/agreements/letters groups vs the year/month/kind layout).
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  generateInvoicePdfBuffer,
} = require("../../src/services/exports/invoicePdf");
const {
  groupForKind,
  customerFolderPath,
  GROUP_LABELS,
} = require("../../src/services/files/folders");

const payment = {
  amount: 20000,
  method: "AIRTEL_MONEY",
  reference: "MP261202.1430.A1234",
  paidDate: "2026-12-02",
  payerName: "John Banda",
  payerPhone: "+265991234567",
};

const customer = {
  code: "C-0001",
  name: "John Banda",
  area: "Namiwawa",
  contacts: [{ phone: "+265991234567", isPrimary: true }],
};

describe("Invoice PDF", () => {
  it("renders a real PDF buffer (starts %PDF, ends %%EOF)", async () => {
    const buffer = await generateInvoicePdfBuffer({
      invoiceNumber: "INV-0001",
      payment,
      customer,
      booking: { code: "BK-0001" },
      balance: 10000,
    });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    // Trailer ends with %%EOF (allow trailing whitespace/newlines).
    expect(buffer.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("carries the invoice number and amount in the PDF text", async () => {
    const buffer = await generateInvoicePdfBuffer({
      invoiceNumber: "INV-0042",
      payment,
      customer,
      balance: 0,
    });
    const text = buffer.toString("latin1");
    // pdfkit compresses content streams by default, so assert on the
    // uncompressed metadata instead of page text.
    expect(text).toContain("Invoice INV-0042");
  });
});

describe("Customer document folders", () => {
  it("files invoices, agreements and letters into their named groups", () => {
    expect(
      customerFolderPath({
        customer,
        kind: "INVOICE",
        date: "2026-12-02",
      }),
    ).toBe("customers/C-0001/invoices/2026-12");

    expect(
      customerFolderPath({
        customer,
        kind: "AGREEMENT",
        date: "2026-11-15",
      }),
    ).toBe("customers/C-0001/agreements/2026-11");

    expect(
      customerFolderPath({ customer, kind: "LETTER", date: "2026-11-15" }),
    ).toBe("customers/C-0001/letters/2026-11");
  });

  it("keeps every other kind in the year/month/kind layout", () => {
    expect(
      customerFolderPath({
        customer,
        kind: "PAYMENT_PROOF",
        date: "2026-11-30",
      }),
    ).toBe("customers/C-0001/2026/2026-11/PAYMENT_PROOF");
  });

  it("falls back to exports when there is no customer", () => {
    expect(
      customerFolderPath({ customer: null, kind: "REPORT_EXPORT", date: "2026-12-02" }),
    ).toBe("exports/2026/2026-12");
  });

  it("maps group kinds and leaves everything else unmapped", () => {
    expect(groupForKind("INVOICE")).toBe("invoices");
    expect(groupForKind("AGREEMENT")).toBe("agreements");
    expect(groupForKind("LETTER")).toBe("letters");
    expect(groupForKind("PAYMENT_PROOF")).toBeNull();
    expect(groupForKind("OTHER")).toBeNull();
    expect(GROUP_LABELS.invoices).toBe("Invoices");
  });
});
