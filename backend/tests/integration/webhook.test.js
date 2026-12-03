// TextBee webhook (spec 8.5): signed delivery status updates and inbound SMS.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createRequire } from "module";
import crypto from "crypto";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "test_access_secret_key_for_vitest";
process.env.JWT_REFRESH_SECRET = "test_refresh_secret_key_for_vitest";
process.env.CORS_ORIGINS = "http://localhost:5173";
process.env.TEXTBEE_WEBHOOK_SECRET = "test_webhook_secret_value_123456";
// WhatsApp: fixed secrets for signature/handshake assertions, and placeholders
// so isConfigured() stays false — tests must never hit the real Graph API.
process.env.WHATSAPP_APP_SECRET = "test_whatsapp_app_secret_abc123";
process.env.WHATSAPP_VERIFY_TOKEN = "test_verify_token_xyz789";
process.env.WHATSAPP_ACCESS_TOKEN = "placeholder_test_access_token";
process.env.WHATSAPP_PHONE_NUMBER_ID = "placeholder_test_phone_id";

const app = require("../../src/app");
const Message = require("../../src/models/Message");
const Customer = require("../../src/models/Customer");

const SECRET = process.env.TEXTBEE_WEBHOOK_SECRET;
const WA_SECRET = process.env.WHATSAPP_APP_SECRET;
const WA_VERIFY = process.env.WHATSAPP_VERIFY_TOKEN;
let mongoServer;

function headerFor(body, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

describe("TextBee webhook", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Message.deleteMany({});
    await Customer.deleteMany({});
  });

  it("WEB-01: rejects an unsigned or wrongly signed payload", async () => {
    const body = JSON.stringify({ webhookEvent: "MESSAGE_SENT", smsBatchId: "b1" });

    const unsigned = await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .send(body);
    expect(unsigned.status).toBe(401);

    const wrong = await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .set("X-Textbee-Signature", headerFor(body).replace(/v1=.*/, "v1=deadbeef"))
      .send(body);
    expect(wrong.status).toBe(401);
  });

  it("WEB-02: moves a queued message to DELIVERED by smsBatchId", async () => {
    const msg = await Message.create({
      customerId: new mongoose.Types.ObjectId(),
      toPhone: "+265991234567",
      channel: "SMS",
      body: "Balance due",
      status: "SENT",
      providerMessageId: "batch-123",
    });

    const body = JSON.stringify({
      webhookEvent: "MESSAGE_DELIVERED",
      smsId: "sms-1",
      smsBatchId: "batch-123",
      idempotencyKey: "deliv-1",
      recipient: "+265991234567",
    });

    const res = await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .set("X-Textbee-Signature", headerFor(body))
      .send(body);

    expect(res.status).toBe(200);
    const updated = await Message.findById(msg._id);
    expect(updated.status).toBe("DELIVERED");
    expect(updated.providerSmsId).toBe("sms-1");
  });

  it("WEB-03: a retried delivery with the same key is processed once", async () => {
    const msg = await Message.create({
      customerId: new mongoose.Types.ObjectId(),
      toPhone: "+265991234567",
      channel: "SMS",
      body: "Balance due",
      status: "SENT",
      providerMessageId: "batch-222",
    });

    const body = JSON.stringify({
      webhookEvent: "MESSAGE_FAILED",
      smsId: "sms-2",
      smsBatchId: "batch-222",
      idempotencyKey: "fail-1",
      errorMessage: "No service",
    });

    for (let i = 0; i < 2; i += 1) {
      const res = await request(app)
        .post("/api/v1/webhooks/textbee")
        .set("Content-Type", "application/json")
        .set("X-Textbee-Signature", headerFor(body))
        .send(body);
      expect(res.status).toBe(200);
    }

    const updated = await Message.findById(msg._id);
    expect(updated.status).toBe("FAILED");
    expect(updated.error).toBe("No service");
  });

  it("WEB-04: never moves a message backwards", async () => {
    const msg = await Message.create({
      customerId: new mongoose.Types.ObjectId(),
      toPhone: "+265991234567",
      channel: "SMS",
      body: "Balance due",
      status: "DELIVERED",
      providerMessageId: "batch-333",
    });

    const body = JSON.stringify({
      webhookEvent: "MESSAGE_SENT",
      smsId: "sms-3",
      smsBatchId: "batch-333",
      idempotencyKey: "sent-late-1",
    });

    await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .set("X-Textbee-Signature", headerFor(body))
      .send(body);

    const updated = await Message.findById(msg._id);
    expect(updated.status).toBe("DELIVERED");
  });

  it("WEB-05: stores an inbound SMS matched to the customer by phone", async () => {
    const customer = await Customer.create({
      code: "C001",
      name: "Test School",
      contacts: [
        { name: "Owner", phone: "0991234567", isPrimary: true },
      ],
    });

    const body = JSON.stringify({
      webhookEvent: "MESSAGE_RECEIVED",
      smsId: "sms-in-1",
      sender: "+265991234567",
      message: "YES, please confirm",
      idempotencyKey: "in-1",
      receivedAt: "2026-11-28T09:14:03.000Z",
    });

    const res = await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .set("X-Textbee-Signature", headerFor(body))
      .send(body);
    expect(res.status).toBe(200);

    const stored = await Message.findOne({ direction: "IN" });
    expect(stored).toBeTruthy();
    expect(stored.status).toBe("RECEIVED");
    expect(stored.toPhone).toBe("+265991234567");
    expect(String(stored.customerId)).toBe(String(customer._id));
    expect(stored.body).toBe("YES, please confirm");

    // the same delivery again must not create a second row
    await request(app)
      .post("/api/v1/webhooks/textbee")
      .set("Content-Type", "application/json")
      .set("X-Textbee-Signature", headerFor(body))
      .send(body);
    expect(await Message.countDocuments({ direction: "IN" })).toBe(1);
  });
});

function waSig(body) {
  return `sha256=${crypto
    .createHmac("sha256", WA_SECRET)
    .update(body)
    .digest("hex")}`;
}

function waPayload(value) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA1", changes: [{ value, field: "messages" }] }],
  });
}

async function postWa(body) {
  return request(app)
    .post("/api/v1/webhooks/whatsapp")
    .set("Content-Type", "application/json")
    .set("X-Hub-Signature-256", waSig(body))
    .send(body);
}

async function waitFor(fn, timeoutMs = 3000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("WhatsApp webhook", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Message.deleteMany({});
    await Customer.deleteMany({});
  });

  it("WA-01: verification handshake answers the challenge as plain text", async () => {
    const ok = await request(app).get("/api/v1/webhooks/whatsapp").query({
      "hub.mode": "subscribe",
      "hub.verify_token": WA_VERIFY,
      "hub.challenge": "12345",
    });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("12345");
    expect(ok.headers["content-type"]).toContain("text/plain");

    const bad = await request(app).get("/api/v1/webhooks/whatsapp").query({
      "hub.mode": "subscribe",
      "hub.verify_token": "wrong_token",
      "hub.challenge": "12345",
    });
    expect(bad.status).toBe(403);

    const missing = await request(app).get("/api/v1/webhooks/whatsapp");
    expect(missing.status).toBe(403);
  });

  it("WA-02: rejects unsigned or wrongly signed deliveries", async () => {
    const body = waPayload({ statuses: [] });

    const unsigned = await request(app)
      .post("/api/v1/webhooks/whatsapp")
      .set("Content-Type", "application/json")
      .send(body);
    expect(unsigned.status).toBe(401);

    const wrong = await request(app)
      .post("/api/v1/webhooks/whatsapp")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", "sha256=deadbeef")
      .send(body);
    expect(wrong.status).toBe(401);
  });

  it("WA-03: acknowledges with 200 and applies a delivery status", async () => {
    const msg = await Message.create({
      customerId: new mongoose.Types.ObjectId(),
      toPhone: "+265991234567",
      channel: "WHATSAPP",
      body: "Booking confirmed",
      status: "SENT",
      providerMessageId: "wamid.OUTBOUND_1",
    });

    const body = waPayload({
      statuses: [
        { id: "wamid.OUTBOUND_1", status: "delivered", timestamp: "1765000000" },
      ],
    });

    const res = await postWa(body);
    expect(res.status).toBe(200);
    expect(res.body.data.received).toBe(true);

    const updated = await waitFor(async () => {
      const m = await Message.findById(msg._id).lean();
      return m && m.status === "DELIVERED" ? m : null;
    });
    expect(updated.status).toBe("DELIVERED");
  });

  it("WA-04: stores an inbound message once and matches the customer", async () => {
    const customer = await Customer.create({
      code: "C001",
      name: "Test School",
      contacts: [{ name: "Owner", phone: "0991234567", isPrimary: true }],
    });

    const body = waPayload({
      messages: [
        {
          id: "wamid.INBOUND_1",
          from: "265991234567",
          type: "text",
          text: { body: "Do you have 50 chairs for Friday?" },
          timestamp: "1765000100",
        },
      ],
    });

    const res = await postWa(body);
    expect(res.status).toBe(200);

    const stored = await waitFor(async () => {
      const m = await Message.findOne({
        webhookIdempotencyKey: "wamid.INBOUND_1",
      }).lean();
      return m || null;
    });
    expect(stored.channel).toBe("WHATSAPP");
    expect(stored.direction).toBe("IN");
    expect(stored.status).toBe("RECEIVED");
    expect(stored.toPhone).toBe("+265991234567");
    expect(String(stored.customerId)).toBe(String(customer._id));
    expect(stored.body).toBe("Do you have 50 chairs for Friday?");

    // Meta redelivers the same message — it must not be stored twice
    const again = await postWa(body);
    expect(again.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect(await Message.countDocuments({ direction: "IN" })).toBe(1);
  });

  it("WA-05: handles image, location and unknown message types without crashing", async () => {
    const body = waPayload({
      messages: [
        {
          id: "wamid.IMG_1",
          from: "265998887777",
          type: "image",
          image: { id: "MEDIA1" },
          timestamp: "1765000200",
        },
        {
          id: "wamid.LOC_1",
          from: "265998887777",
          type: "location",
          location: {
            latitude: -15.78,
            longitude: 35.0,
            name: "Kanengo",
            address: "Lilongwe",
          },
          timestamp: "1765000201",
        },
        {
          id: "wamid.UNK_1",
          from: "265998887777",
          type: "order",
          order: { id: "O-1" },
          timestamp: "1765000202",
        },
      ],
    });

    const res = await postWa(body);
    expect(res.status).toBe(200);

    const rows = await waitFor(async () => {
      const found = await Message.find({ direction: "IN" }).lean();
      return found.length === 3 ? found : null;
    });
    const byKey = Object.fromEntries(rows.map((r) => [r.webhookIdempotencyKey, r]));
    expect(byKey["wamid.IMG_1"].body).toBe("[image]");
    expect(byKey["wamid.LOC_1"].body).toBe("Kanengo, Lilongwe");
    expect(byKey["wamid.UNK_1"].body).toBe("[order]");
    for (const row of rows) expect(row.status).toBe("RECEIVED");
  });

  it("WA-06: auto-reply stays dormant in tests and inbound is still stored", async () => {
    const whatsapp = require("../../src/config/whatsapp");
    expect(whatsapp.isConfigured()).toBe(false);

    const body = waPayload({
      messages: [
        {
          id: "wamid.INBOUND_2",
          from: "265991112222",
          type: "text",
          text: { body: "hi" },
          timestamp: "1765000300",
        },
      ],
    });

    const res = await postWa(body);
    expect(res.status).toBe(200);
    await waitFor(() =>
      Message.findOne({ webhookIdempotencyKey: "wamid.INBOUND_2" }).lean(),
    );
    // no outbound WhatsApp row is ever created by the webhook path
    expect(await Message.countDocuments({ channel: "WHATSAPP", direction: "OUT" })).toBe(0);
  });
});
