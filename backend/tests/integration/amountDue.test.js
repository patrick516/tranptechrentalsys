// Integration tests for the amount-due endpoints, including the manual
// broken-chairs options (qty / price / settlement) that change the total,
// the prefilled texts, the PDF and the share payload.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createRequire } from "module";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const argon2 = require("argon2");

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "test_access_secret_key_for_vitest";
process.env.JWT_REFRESH_SECRET = "test_refresh_secret_key_for_vitest";
process.env.CORS_ORIGINS = "http://localhost:5173";

const app = require("../../src/app");
const User = require("../../src/models/User");
const Customer = require("../../src/models/Customer");
const LedgerEntry = require("../../src/models/LedgerEntry");
const Payment = require("../../src/models/Payment");

let mongoServer;
let adminToken;
let customerId;

describe("Amount-due endpoints", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Customer.deleteMany({}),
      LedgerEntry.deleteMany({}),
      Payment.deleteMany({}),
    ]);

    const passwordHash = await argon2.hash("AdminPass12345!", {
      type: argon2.argon2id,
    });
    await User.create({
      name: "Admin User",
      email: "admin@tranptech.mw",
      passwordHash,
      role: "ADMIN",
      status: "ACTIVE",
    });

    const customer = await Customer.create({
      code: "C-0007",
      name: "Magombo Church",
      type: "BUSINESS",
      status: "ACTIVE",
      area: "Blantyre",
      contacts: [{ name: "John Banda", phone: "0995049331", isPrimary: true }],
    });
    customerId = String(customer._id);

    // Charges MK 38,000, nothing paid yet → amount due MK 38,000.
    await LedgerEntry.create({
      customerId: customer._id,
      type: "HIRE",
      date: "2026-12-01",
      dueDate: "2026-12-01",
      amount: 38000,
      description: "Hire",
      source: "SYSTEM",
    });

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "admin@tranptech.mw", password: "AdminPass12345!" });
    adminToken = loginRes.body.data.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it("returns the plain amount due when no broken chairs are given", async () => {
    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.amountDue).toBe(38000);
    expect(res.body.data.broken).toBeNull();
    expect(res.body.data.total).toBe(38000);
    expect(res.body.data.message).toContain("MK 38,000");
    expect(res.body.data.message).not.toContain("broken");
  });

  it("adds broken chairs to the total when the client pays", async () => {
    const res = await request(app)
      .get(
        `/api/v1/invoices/amount-due/${customerId}?brokenQty=3&brokenPrice=4000&settlement=PAYS`,
      )
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.broken).toEqual({
      qty: 3,
      pricePerChair: 4000,
      settlement: "PAYS",
      amount: 12000,
      charge: 12000,
    });
    expect(res.body.data.total).toBe(50000);
    expect(res.body.data.message).toContain("MK 50,000");
    expect(res.body.data.emailBody).toContain(
      "TOTAL WITH BROKEN CHAIRS: MK 50,000",
    );
  });

  it("keeps the total unchanged when the client replaces the chairs", async () => {
    const res = await request(app)
      .get(
        `/api/v1/invoices/amount-due/${customerId}?brokenQty=3&brokenPrice=4000&settlement=REPLACES`,
      )
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.broken.charge).toBe(0);
    expect(res.body.data.total).toBe(38000);
    expect(res.body.data.message).toContain("replaced by you — not charged");
  });

  it("rejects an invalid settlement value", async () => {
    const res = await request(app)
      .get(
        `/api/v1/invoices/amount-due/${customerId}?brokenQty=3&brokenPrice=4000&settlement=MAYBE`,
      )
      .set(auth());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("serves a PDF that reflects the broken-chairs query", async () => {
    const res = await request(app)
      .get(
        `/api/v1/invoices/amount-due/${customerId}/pdf?brokenQty=3&brokenPrice=4000&settlement=PAYS`,
      )
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.body.subarray(0, 4).toString("latin1")).toBe("%PDF");
    // Info dictionary (uncompressed) flips to "Total due" with broken chairs.
    expect(res.body.toString("latin1")).toContain("Total due 2026-");
  });

  it("echoes the edited message and broken totals from the share endpoint", async () => {
    const res = await request(app)
      .post(`/api/v1/invoices/amount-due/${customerId}/share`)
      .set(auth())
      .send({
        message: "Please settle MK 50,000 for the chairs.",
        brokenQty: 3,
        brokenPrice: 4000,
        settlement: "PAYS",
      });
    expect(res.status).toBe(200);
    expect(res.body.data.delivered).toBe(false); // WhatsApp not configured in tests
    expect(res.body.data.message).toBe("Please settle MK 50,000 for the chairs.");
    expect(res.body.data.waLink).toContain(
      encodeURIComponent("Please settle MK 50,000 for the chairs."),
    );
    expect(res.body.data.emailBody).toContain(
      "TOTAL WITH BROKEN CHAIRS: MK 50,000",
    );
  });
});
