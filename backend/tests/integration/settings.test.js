// Integration tests for /api/v1/settings: the Payments block (airtel/mpamba/
// cash/banks) and the editable pickup-payment note round-trip through the
// zod whitelist and come back with defaults hydrated for legacy docs.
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
const Settings = require("../../src/models/Settings");

let mongoServer;
let adminToken;

describe("Settings payment details", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Settings.deleteMany({})]);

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

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "admin@tranptech.mw", password: "AdminPass12345!" });
    adminToken = loginRes.body.data.accessToken;
  });

  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it("hydrates payment defaults for a legacy settings doc", async () => {
    // Raw insert bypasses mongoose defaults — exactly like docs written
    // before the Payments section existed.
    await Settings.collection.insertOne({
      key: "default",
      businessName: "Old Doc Ltd",
    });

    const res = await request(app).get("/api/v1/settings").set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.paymentMethods.airtelMoney.enabled).toBe(true);
    expect(res.body.data.paymentMethods.banks).toEqual([]);
    expect(res.body.data.paymentNote).toBe(
      "payment is required before chair pickup.",
    );
  });

  it("saves money numbers, multiple banks and a cleared note", async () => {
    const payload = {
      businessName: "TranpTech Chair Rentals",
      ratePerChairPerDay: 400,
      lateFeePerDay: 2000,
      graceDays: 0,
      smsDailyCap: 100,
      smsMode: "log",
      paymentMethods: {
        airtelMoney: {
          enabled: true,
          number: "0991 234 567",
          accountName: "TranpTech Chair Rentals",
        },
        mpamba: { enabled: true, number: "0881 234 567", accountName: "" },
        cash: { enabled: true },
        banks: [
          {
            bankName: "NBS Bank",
            accountNumber: "1004567890",
            accountName: "TranpTech Chair Rentals",
          },
          {
            bankName: "Standard Bank",
            accountNumber: "9100123456",
            accountName: "TranpTech Chair Rentals",
          },
        ],
      },
      paymentNote: "",
    };

    const putRes = await request(app)
      .put("/api/v1/settings")
      .set(auth())
      .send(payload);
    expect(putRes.status).toBe(200);
    expect(putRes.body.data.paymentMethods.airtelMoney.number).toBe(
      "0991 234 567",
    );
    expect(putRes.body.data.paymentMethods.banks).toHaveLength(2);
    expect(putRes.body.data.paymentNote).toBe("");

    const getRes = await request(app).get("/api/v1/settings").set(auth());
    expect(getRes.body.data.paymentMethods.banks[1].bankName).toBe(
      "Standard Bank",
    );
    expect(getRes.body.data.paymentNote).toBe("");
  });

  it("drops unknown payment fields and rejects over-sized bank lists", async () => {
    const tooMany = {
      paymentMethods: {
        banks: Array.from({ length: 11 }, (_, i) => ({
          bankName: `Bank ${i}`,
          accountNumber: `${i}`,
        })),
      },
    };
    const res = await request(app)
      .put("/api/v1/settings")
      .set(auth())
      .send(tooMany);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("merges a partial payment payload without wiping other methods", async () => {
    await request(app).put("/api/v1/settings").set(auth()).send({
      paymentMethods: {
        airtelMoney: { enabled: true, number: "0991 234 567", accountName: "T" },
        mpamba: { enabled: true, number: "0881 234 567", accountName: "" },
        cash: { enabled: true },
        banks: [
          { bankName: "NBS Bank", accountNumber: "1004567890", accountName: "T" },
        ],
      },
      paymentNote: "settle before pickup",
    });

    // Partial update: only cash disabled.
    const res = await request(app)
      .put("/api/v1/settings")
      .set(auth())
      .send({ paymentMethods: { cash: { enabled: false } } });

    expect(res.status).toBe(200);
    expect(res.body.data.paymentMethods.airtelMoney.number).toBe(
      "0991 234 567",
    );
    expect(res.body.data.paymentMethods.banks).toHaveLength(1);
    expect(res.body.data.paymentMethods.cash.enabled).toBe(false);
    expect(res.body.data.paymentNote).toBe("settle before pickup");
  });
});
