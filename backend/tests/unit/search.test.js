// Global search: regex escaping, phone digit forms, and the query filters
// that fan one query out across collections.
import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  escapeRegex,
  digitForms,
  customerFilter,
  bookingFilter,
  paymentFilter,
  ledgerFilter,
  stockFilter,
  promiseFilter,
  formatCustomerHit,
  MIN_QUERY_LENGTH,
} = require("../../src/services/search.service");

describe("escapeRegex", () => {
  it("treats regex metacharacters as literal text", () => {
    const rx = new RegExp(escapeRegex("C-0003 (Magombo)"), "i");
    expect(rx.test("C-0003 (Magombo)")).toBe(true);
    expect(rx.test("C-0003 Magombo")).toBe(false);
  });

  it("still matches plain substrings", () => {
    const rx = new RegExp(escapeRegex("magombo"), "i");
    expect(rx.test("Magombo Assemblies of God")).toBe(true);
  });
});

describe("digitForms", () => {
  it("normalises local and international phone formats", () => {
    expect(digitForms("0995 049 331")).toContain("265995049331");
    expect(digitForms("+265 995 049 331")).toContain("0995049331");
    expect(digitForms("265995049331")).toContain("0995049331");
  });

  it("ignores short or non-numeric queries", () => {
    expect(digitForms("C-3")).toEqual([]);
    expect(digitForms("mag")).toEqual([]);
  });
});

describe("collection filters", () => {
  it("searches customers by code, name, area, contacts and phone", () => {
    const filter = customerFilter("magombo");
    const fields = filter.$or.map((term) => Object.keys(term)[0]);
    expect(fields).toEqual(
      expect.arrayContaining([
        "code",
        "name",
        "area",
        "contacts.name",
        "contacts.phone",
      ]),
    );
  });

  it("scopes bookings/payments/ledger/promises to matched customers when ids are given", () => {
    const ids = ["abc"];
    expect(bookingFilter("magombo", ids).$or).toContainEqual({
      customerId: { $in: ids },
    });
    expect(paymentFilter("magombo", ids).$or).toContainEqual({
      customerId: { $in: ids },
    });
    expect(ledgerFilter("magombo", ids).$or).toContainEqual({
      customerId: { $in: ids },
    });
    expect(promiseFilter("magombo", ids).$or).toContainEqual({
      customerId: { $in: ids },
    });
  });

  it("matches payments and ledger by exact amount for numeric queries", () => {
    expect(paymentFilter("20000").$or).toContainEqual({ amount: 20000 });
    expect(ledgerFilter("MK 20,000").$or).toContainEqual({ amount: 20000 });
    expect(paymentFilter("15").$or).not.toContainEqual({ amount: 15 });
  });

  it("searches stock by note, type and date", () => {
    const filter = stockFilter("PURCHASE");
    expect(filter.$or).toEqual([
      { note: expect.any(RegExp) },
      { type: expect.any(RegExp) },
      { date: expect.any(RegExp) },
    ]);
  });
});

describe("result formatting", () => {
  it("builds a customer hit that opens the detail drawer", () => {
    const hit = formatCustomerHit({
      _id: "c1",
      code: "C-0003",
      name: "Magombo Assemblies of God Church - Blantyre",
      type: "CHURCH",
      status: "ACTIVE",
      area: "Magombo",
    });
    expect(hit.title).toContain("Magombo");
    expect(hit.subtitle).toContain("C-0003");
    expect(hit.route).toBe("/customers?open=c1");
  });
});

describe("query length gate", () => {
  it("exports the minimum length the API enforces", () => {
    expect(MIN_QUERY_LENGTH).toBe(2);
  });
});
