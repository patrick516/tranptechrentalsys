// Public static pages: served without auth, outside API validation middleware.
import { describe, it, expect } from "vitest";
import request from "supertest";

process.env.NODE_ENV = "test";
process.env.JWT_ACCESS_SECRET = "test_access_secret_key_for_vitest";
process.env.JWT_REFRESH_SECRET = "test_refresh_secret_key_for_vitest";
process.env.CORS_ORIGINS = "http://localhost:5173";

const app = require("../../src/app");

const PAGES = [
  {
    path: "/privacy",
    markers: [
      "Privacy Policy",
      "Tranptech Chair Rentals",
      "tranptechsystems@gmail.com",
      "WhatsApp",
      "Last updated: 3 December 2026",
    ],
  },
  {
    path: "/terms",
    markers: [
      "Terms of Hire",
      "Tranptech Chair Rentals",
      "via WhatsApp",
      "tranptechsystems@gmail.com",
    ],
  },
  {
    path: "/data-deletion",
    markers: [
      "Data Deletion",
      "DELETE MY DATA",
      "tranptechsystems@gmail.com",
      "within 30 days",
    ],
  },
];

describe("Public pages", () => {
  for (const { path, markers } of PAGES) {
    it(`GET ${path} → 200 text/html without auth`, async () => {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.headers["cache-control"]).toContain("public");
      for (const marker of markers) {
        expect(res.text).toContain(marker);
      }
    });
  }

  it("is mounted outside API validation (no auth challenge on pages)", async () => {
    const res = await request(app).get("/privacy");
    expect(res.status).toBe(200);
    expect(res.headers["www-authenticate"]).toBeUndefined();
    expect(res.body.error).toBeUndefined();
  });
});
