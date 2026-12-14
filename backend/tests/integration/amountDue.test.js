// Integration tests for the amount-due endpoints and the persisted damage
// assessment: rows saved through PUT /bookings/:id/damage mirror into the
// ledger (idempotently), editing a row recalculates every total, REPLACES
// rows never charge, payments received are reported, and the return flow
// seeds rows from lost/damaged chairs.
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
const Booking = require("../../src/models/Booking");
const LedgerEntry = require("../../src/models/LedgerEntry");
const Payment = require("../../src/models/Payment");
const DamageAssessment = require("../../src/models/DamageAssessment");
const Settings = require("../../src/models/Settings");

let mongoServer;
let adminToken;
let customerId;
let bookingId;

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
      Booking.deleteMany({}),
      LedgerEntry.deleteMany({}),
      Payment.deleteMany({}),
      DamageAssessment.deleteMany({}),
      Settings.deleteMany({}),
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

    const booking = await Booking.create({
      code: "B-0001",
      customerId: customer._id,
      status: "OUT",
      startDate: "2026-11-30",
      endDate: "2026-12-10",
      qty: 10,
      qtyOut: 10,
      ratePerChairPerDay: 15000,
    });
    bookingId = String(booking._id);

    // Charges MK 150,000, nothing paid yet → amount due MK 150,000.
    await LedgerEntry.create({
      bookingId: booking._id,
      customerId: customer._id,
      type: "HIRE",
      date: "2026-11-30",
      dueDate: "2026-11-30",
      amount: 150000,
      description: "Hire",
      source: "SYSTEM",
    });

    // Default prices the assessment rows prefill with (22,000 / 5,000).
    await Settings.create({
      key: "default",
      brokenChairPriceDefault: 22000,
      repairCostPerChairDefault: 5000,
    });

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "admin@tranptech.mw", password: "AdminPass12345!" });
    adminToken = loginRes.body.data.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it("returns the plain amount due when nothing is assessed", async () => {
    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.amountDue).toBe(150000);
    expect(res.body.data.total).toBe(150000);
    expect(res.body.data.damage.rowCount).toBe(0);
    expect(res.body.data.damage.charge).toBe(0);
    expect(res.body.data.message).toContain("MK 150,000");
    expect(res.body.data.message).not.toContain("broken");
    expect(res.body.data.damageDefaults).toEqual({
      brokenPrice: 22000,
      repairCost: 5000,
    });
    expect(res.body.data.assessableBookings[0].code).toBe("B-0001");
  });

  it("saves damage rows, mirrors them into the ledger and updates totals", async () => {
    const put = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
          { kind: "CRACKED", qty: 2, unitPrice: 5000, settlement: "PAYS" },
        ],
      });
    expect(put.status).toBe(200);
    expect(put.body.data.summary.charge).toBe(4 * 22000 + 2 * 5000);

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.damage.charge).toBe(98000);
    // Hire 150,000 + damage 98,000, nothing paid → 248,000.
    expect(res.body.data.amountDue).toBe(248000);
    expect(res.body.data.withoutDamage).toBe(150000);
    expect(res.body.data.total).toBe(248000);
    expect(res.body.data.message).toContain("MK 248,000");
    expect(res.body.data.message).toContain(
      "4 broken chairs (MK 88,000) and 2 cracked chairs (MK 10,000)",
    );
    expect(res.body.data.emailBody).toContain(
      "Without damage & repairs: MK 150,000",
    );

    // Two ledger entries, keyed so re-saving never duplicates a charge.
    const entries = await LedgerEntry.find({
      idempotencyKey: { $regex: "^DAMAGE:" },
    }).lean();
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.type).sort()).toEqual([
      "DAMAGE_FEE",
      "LOSS_FEE",
    ]);
    expect(entries.reduce((s, e) => s + e.amount, 0)).toBe(98000);
    expect(entries.every((e) => !e.voidedAt)).toBe(true);
    // Damage entries are flagged managed — the dialog edits them through the
    // damage rows, never by voiding directly.
    expect(res.body.data.chargeLines.some((l) => l.managed)).toBe(true);
  });

  it("updates the same ledger entry when a row's qty or price changes", async () => {
    const put1 = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { kind: "BROKEN", qty: 3, unitPrice: 22000, settlement: "PAYS" },
        ],
      });
    expect(put1.status).toBe(200);
    const itemId = put1.body.data.assessment.items[0]._id;
    expect(itemId).toBeTruthy();

    // Moreen's story: 3 broken became 4 — echo the id so the same entry updates.
    const put2 = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { _id: itemId, kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
        ],
      });
    expect(put2.status).toBe(200);

    const entries = await LedgerEntry.find({
      idempotencyKey: { $regex: "^DAMAGE:" },
    }).lean();
    expect(entries).toHaveLength(1); // still one entry — updated, not duplicated
    expect(entries[0].qty).toBe(4);
    expect(entries[0].amount).toBe(88000);
    expect(entries[0].voidedAt).toBeFalsy();

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.body.data.amountDue).toBe(238000); // 150,000 + 88,000
    expect(res.body.data.damage.charge).toBe(88000);
  });

  it("voids the ledger entry when the row is removed", async () => {
    const put1 = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
        ],
      });
    expect(put1.status).toBe(200);

    const put2 = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({ items: [] });
    expect(put2.status).toBe(200);

    const entries = await LedgerEntry.find({
      idempotencyKey: { $regex: "^DAMAGE:" },
    }).lean();
    expect(entries).toHaveLength(1);
    expect(entries[0].voidedAt).toBeTruthy();

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.body.data.amountDue).toBe(150000);
    expect(res.body.data.damage.rowCount).toBe(0);
  });

  it("never charges client-replaces or waived rows", async () => {
    const res0 = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { kind: "BROKEN", qty: 3, unitPrice: 22000, settlement: "REPLACES" },
          { kind: "CRACKED", qty: 2, unitPrice: 5000, settlement: "WAIVED" },
        ],
      });
    expect(res0.status).toBe(200);
    expect(res0.body.data.summary.charge).toBe(0);

    const entries = await LedgerEntry.find({
      idempotencyKey: { $regex: "^DAMAGE:" },
    }).lean();
    expect(entries).toHaveLength(0); // nothing chargeable → nothing posted

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.body.data.amountDue).toBe(150000);
    expect(res.body.data.damage.rowCount).toBe(2);
    expect(res.body.data.damage.replaceQty).toBe(3);
    expect(res.body.data.damage.waivedQty).toBe(2);
    expect(res.body.data.message).toContain("not charged");
    expect(res.body.data.message).toContain("waived by us");
  });

  it("lists charge lines and lets staff void a wrong charge and waive a forgiven one", async () => {
    // The daily job posted two late fees: one by mistake, one the customer
    // talked us out of. Both show up as editable charge lines.
    const mistaken = await LedgerEntry.create({
      customerId,
      bookingId,
      type: "LATE_FEE",
      date: "2026-12-01",
      dueDate: "2026-12-01",
      amount: 24000,
      description: "Late fee",
      source: "SYSTEM",
    });
    await LedgerEntry.create({
      customerId,
      bookingId,
      type: "LATE_FEE",
      date: "2026-12-02",
      dueDate: "2026-12-02",
      amount: 24000,
      description: "Late fee",
      source: "SYSTEM",
    });

    const before = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(before.body.data.amountDue).toBe(198000); // 150k + 24k + 24k
    expect(before.body.data.chargeLines).toHaveLength(3);
    expect(
      before.body.data.chargeLines.every((l) => l.managed === false),
    ).toBe(true);
    expect(before.body.data.chargeLines[0].amount).toBeGreaterThan(0);

    // Wrong charge → void it (the row disappears from the balance).
    const voided = await request(app)
      .post(`/api/v1/ledger/${mistaken._id}/void`)
      .set(auth())
      .send({ reason: "Return was marked late by mistake" });
    expect(voided.status).toBe(200);

    const afterVoid = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(afterVoid.body.data.amountDue).toBe(174000);
    expect(afterVoid.body.data.chargeLines).toHaveLength(2);

    // Forgiven charge → waive it: the charge stays visible and a negative
    // adjustment cancels it, so the statement reads honestly.
    const waived = await request(app)
      .post("/api/v1/ledger/adjustments")
      .set(auth())
      .send({
        customerId,
        bookingId,
        amount: -24000,
        reason: "Late fee agreed to be forgiven",
      });
    expect(waived.status).toBe(201);

    const afterWaive = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(afterWaive.body.data.amountDue).toBe(150000);
    expect(afterWaive.body.data.credits).toBe(-24000);
    expect(afterWaive.body.data.chargeLines).toHaveLength(3);
    expect(
      afterWaive.body.data.chargeLines.some(
        (l) => l.amount === -24000 && l.type === "ADJUSTMENT",
      ),
    ).toBe(true);
    // The original charge line is still there — waived, not hidden.
    expect(
      afterWaive.body.data.chargeLines.filter((l) => l.amount === 24000),
    ).toHaveLength(1);
  });

  it("rejects invalid damage rows", async () => {
    const res = await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({ items: [{ kind: "BROKEN", qty: 0, unitPrice: 1000 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");

    const missing = await request(app)
      .put("/api/v1/bookings/000000000000000000000000/damage")
      .set(auth())
      .send({ items: [{ kind: "BROKEN", qty: 1, unitPrice: 1000 }] });
    expect(missing.status).toBe(404);
  });

  it("reports payments received so far and nets them off", async () => {
    await Payment.create({
      customerId,
      bookingId,
      amount: 50000,
      paidDate: "2026-12-05",
      method: "AIRTEL_MONEY",
      reference: "MP123",
      status: "CONFIRMED",
    });

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}`)
      .set(auth());
    expect(res.body.data.payments).toBe(50000);
    expect(res.body.data.amountDue).toBe(100000); // 150,000 − 50,000
    expect(res.body.data.paymentList).toEqual([
      {
        paidDate: "2026-12-05",
        method: "Airtel Money",
        amount: 50000,
        reference: "MP123",
      },
    ]);
    expect(res.body.data.message).toContain("Payments received so far: MK 50,000.");
    expect(res.body.data.emailBody).toContain(
      "2026-12-05 · Airtel Money · MK 50,000 · MP123",
    );
  });

  it("seeds assessment rows from a booking return using the settings prices", async () => {
    const customer2 = await Customer.create({
      code: "C-0008",
      name: "Moreen Chistonga",
      type: "INDIVIDUAL",
      status: "ACTIVE",
      contacts: [{ name: "Moreen", phone: "265986236258", isPrimary: true }],
    });
    const booking2 = await Booking.create({
      code: "B-0002",
      customerId: customer2._id,
      status: "OUT",
      startDate: "2026-11-30",
      endDate: "2026-12-10",
      qty: 10,
      qtyOut: 10,
      ratePerChairPerDay: 15000,
    });

    // 6 chairs came back, 4 are broken/unreturned → BROKEN row × default price.
    const ret = await request(app)
      .post(`/api/v1/bookings/${booking2._id}/return`)
      .set(auth())
      .send({ returnDate: "2026-12-10", qtyReturned: 6, qtyLost: 4 });
    expect(ret.status).toBe(200);

    const assessment = await DamageAssessment.findOne({
      bookingId: booking2._id,
    }).lean();
    expect(assessment).toBeTruthy();
    expect(assessment.items).toHaveLength(1);
    expect(assessment.items[0]).toMatchObject({
      kind: "BROKEN",
      qty: 4,
      unitPrice: 22000, // from Settings.brokenChairPriceDefault
      settlement: "PAYS_REPLACE", // unreturned chairs → client pays replacement
    });

    // The statement picks the seeded row up: 4 × 22,000 = 88,000 on top.
    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customer2._id}`)
      .set(auth());
    expect(res.body.data.damage.rowCount).toBe(1);
    expect(res.body.data.damage.charge).toBe(88000);
    expect(res.body.data.amountDue).toBe(88000); // no hire entries for this one
    expect(res.body.data.message).toContain("4 broken chairs (MK 88,000)");
    expect(res.body.data.openBookings).toHaveLength(0); // fully returned
    expect(res.body.data.assessableBookings[0].code).toBe("B-0002");
  });

  it("serves a PDF that reflects the damage rows", async () => {
    await request(app)
      .put(`/api/v1/bookings/${bookingId}/damage`)
      .set(auth())
      .send({
        items: [
          { kind: "BROKEN", qty: 4, unitPrice: 22000, settlement: "PAYS" },
        ],
      });

    const res = await request(app)
      .get(`/api/v1/invoices/amount-due/${customerId}/pdf`)
      .set(auth());
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.body.subarray(0, 4).toString("latin1")).toBe("%PDF");
    // Info dictionary (uncompressed) flips to "Total due" with damage rows.
    expect(res.body.toString("latin1")).toContain("Total due 2026-");
  });

  it("echoes the edited message from the share endpoint", async () => {
    const res = await request(app)
      .post(`/api/v1/invoices/amount-due/${customerId}/share`)
      .set(auth())
      .send({ message: "Please settle MK 248,000 for the chairs." });
    expect(res.status).toBe(200);
    expect(res.body.data.delivered).toBe(false); // WhatsApp not configured in tests
    expect(res.body.data.message).toBe(
      "Please settle MK 248,000 for the chairs.",
    );
    expect(res.body.data.waLink).toContain(
      encodeURIComponent("Please settle MK 248,000 for the chairs."),
    );
    expect(res.body.data.emailBody).toContain("AMOUNT DUE:");
  });
});
