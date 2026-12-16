// Integration tests for POST /api/v1/systems/payments/:id/receipt — the
// recovery path for payments whose receipt PDF failed on first attempt.
// Regeneration must file the PDF, stamp receiptNo, be idempotent and audit.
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
const SystemClient = require("../../src/models/SystemClient");
const SystemJob = require("../../src/models/SystemJob");
const SystemPayment = require("../../src/models/SystemPayment");
const Document = require("../../src/models/Document");
const { AuditLog } = require("../../src/utils/audit");

let mongoServer;
let adminToken;
let paymentId;

const receiptUrl = (id) => `/api/v1/systems/payments/${id}/receipt`;

describe("Systems receipt regeneration", () => {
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
      SystemClient.deleteMany({}),
      SystemJob.deleteMany({}),
      SystemPayment.deleteMany({}),
      Document.deleteMany({}),
      AuditLog.deleteMany({}),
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

    const client = await SystemClient.create({
      code: "SC-0001",
      name: "DD Investment",
      phone: "+265991122334",
      location: "Blantyre",
    });
    const job = await SystemJob.create({
      clientId: client._id,
      code: "JOB-0001",
      title: "CCTV install",
      status: "IN_PROGRESS",
      quotedAmount: 150000,
    });
    const payment = await SystemPayment.create({
      jobId: job._id,
      clientId: client._id,
      amount: 50000,
      paidDate: "2026-12-15",
      method: "CASH",
      status: "CONFIRMED",
    });
    paymentId = String(payment._id);

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "admin@tranptech.mw", password: "AdminPass12345!" });
    adminToken = loginRes.body.data.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it("generates and files a receipt for a payment that missed one", async () => {
    const res = await request(app).post(receiptUrl(paymentId)).set(auth());

    expect(res.status).toBe(201);
    expect(res.body.receipt.number).toMatch(/^RCT-/);
    expect(res.body.data.receiptNo).toBe(res.body.receipt.number);

    const doc = await Document.findOne({
      systemPaymentId: paymentId,
      kind: "RECEIPT",
    }).lean();
    expect(doc).toBeTruthy();
    expect(doc.title).toContain(res.body.receipt.number);

    const payment = await SystemPayment.findById(paymentId).lean();
    expect(payment.receiptNo).toBe(res.body.receipt.number);

    const audit = await AuditLog.findOne({
      action: "SYSTEM_RECEIPT_REGENERATED",
    }).lean();
    expect(audit).toBeTruthy();
    expect(audit.entityId).toBe(paymentId);
  });

  it("is idempotent — a second call returns the filed receipt", async () => {
    const first = await request(app).post(receiptUrl(paymentId)).set(auth());
    expect(first.status).toBe(201);

    const second = await request(app).post(receiptUrl(paymentId)).set(auth());
    expect(second.status).toBe(200);
    expect(second.body.receipt.id).toBe(first.body.receipt.id);
    expect(second.body.receipt.number).toBe(first.body.receipt.number);

    const count = await Document.countDocuments({
      systemPaymentId: paymentId,
      kind: "RECEIPT",
    });
    expect(count).toBe(1);
  });

  it("rejects void payments with 400 and unknown ids with 404", async () => {
    const payment = await SystemPayment.findById(paymentId);
    payment.status = "VOID";
    await payment.save();

    const voided = await request(app).post(receiptUrl(paymentId)).set(auth());
    expect(voided.status).toBe(400);

    const missing = await request(app)
      .post(receiptUrl("64b000000000000000000000"))
      .set(auth());
    expect(missing.status).toBe(404);
  });

  it("requires an authenticated staff member", async () => {
    const anon = await request(app).post(receiptUrl(paymentId));
    expect(anon.status).toBe(401);
  });
});
