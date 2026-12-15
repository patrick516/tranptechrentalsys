// Business settings read and update routes (/api/v1/settings)
const express = require("express");
const path = require("path");
const fsp = require("fs/promises");
const multer = require("multer");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const { validate } = require("../middleware/validate");
const { AppError } = require("../middleware/errors");
const Settings = require("../models/Settings");
const { uploadBuffer } = require("../services/files/storage");
const storageConfig = require("../config/storage");
const { writeAuditLog } = require("../utils/audit");

const router = express.Router();

const bankSchema = z.object({
  bankName: z.string().trim().max(120).default(""),
  accountName: z.string().trim().max(160).default(""),
  accountNumber: z.string().trim().max(64).default(""),
});

const moneyMethodSchema = z.object({
  enabled: z.boolean(),
  number: z.string().trim().max(40).default(""),
  accountName: z.string().trim().max(160).default(""),
});

const paymentMethodsSchema = z.object({
  airtelMoney: moneyMethodSchema.optional(),
  mpamba: moneyMethodSchema.optional(),
  cash: z.object({ enabled: z.boolean() }).optional(),
  banks: z.array(bankSchema).max(10).optional(),
});

const brandingSchema = z.object({
  rentalsLogoUrl: z.string().trim().max(500).optional(),
  rentalsLogoPublicId: z.string().trim().max(300).optional(),
  systemsLogoUrl: z.string().trim().max(500).optional(),
  systemsLogoPublicId: z.string().trim().max(300).optional(),
  groupLogoUrl: z.string().trim().max(500).optional(),
  groupLogoPublicId: z.string().trim().max(300).optional(),
  signatureUrl: z.string().trim().max(500).optional(),
  signaturePublicId: z.string().trim().max(300).optional(),
});

const contactSchema = z.object({
  phone: z.string().trim().max(40).optional(),
  phone2: z.string().trim().max(40).optional(),
  whatsapp: z.string().trim().max(40).optional(),
  email: z.string().trim().max(120).optional(),
  website: z.string().trim().max(160).optional(),
  locations: z.string().trim().max(300).optional(),
  address: z.string().trim().max(300).optional(),
  rentalsTagline: z.string().trim().max(200).optional(),
  systemsTagline: z.string().trim().max(200).optional(),
});

const updateSettingsSchema = z.object({
  businessName: z.string().trim().min(1).max(160).optional(),
  ratePerChairPerDay: z.number().int().nonnegative().optional(),
  lateFeePerDay: z.number().int().nonnegative().optional(),
  graceDays: z.number().int().nonnegative().optional(),
  // Damage-assessment row defaults (replacement price / repair cost).
  brokenChairPriceDefault: z.number().int().nonnegative().optional(),
  repairCostPerChairDefault: z.number().int().nonnegative().optional(),
  depositRequiredDefault: z.boolean().optional(),
  smsDailyCap: z.number().int().nonnegative().optional(),
  smsMode: z.enum(["live", "log"]).optional(),
  paymentMethods: paymentMethodsSchema.optional(),
  // Empty string hides the pickup-payment sentence on statements/invoices.
  paymentNote: z.string().trim().max(300).optional(),
  branding: brandingSchema.optional(),
  contact: contactSchema.optional(),
});

// Slots the Branding section can replace: each maps to one Settings field.
const BRANDING_SLOTS = {
  rentalsLogo: { urlField: "rentalsLogoUrl", idField: "rentalsLogoPublicId" },
  systemsLogo: { urlField: "systemsLogoUrl", idField: "systemsLogoPublicId" },
  groupLogo: { urlField: "groupLogoUrl", idField: "groupLogoPublicId" },
  signature: { urlField: "signatureUrl", idField: "signaturePublicId" },
};

const brandingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new AppError("Logo must be a PNG, JPG, WEBP or SVG", 400, "VALIDATION_ERROR"));
  },
});

function runBrandingUpload(req, res, next) {
  brandingUpload.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return next(new AppError("Logo is larger than the 5 MB limit", 400, "VALIDATION_ERROR"));
    }
    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      return next(new AppError("Unexpected file field", 400, "VALIDATION_ERROR"));
    }
    return next(err);
  });
}

// Docs saved before the Payments section existed lack paymentMethods /
// paymentNote — hydrate them so clients always see the full shape.
function withPaymentDefaults(doc) {
  const defaults = new Settings().toObject();
  return {
    ...defaults,
    ...doc,
    paymentMethods: {
      ...defaults.paymentMethods,
      ...(doc.paymentMethods || {}),
      airtelMoney: {
        ...defaults.paymentMethods.airtelMoney,
        ...(doc.paymentMethods?.airtelMoney || {}),
      },
      mpamba: {
        ...defaults.paymentMethods.mpamba,
        ...(doc.paymentMethods?.mpamba || {}),
      },
      cash: {
        ...defaults.paymentMethods.cash,
        ...(doc.paymentMethods?.cash || {}),
      },
      banks: doc.paymentMethods?.banks ?? defaults.paymentMethods.banks,
    },
    paymentNote:
      doc.paymentNote !== undefined
        ? doc.paymentNote
        : defaults.paymentNote,
    branding: { ...defaults.branding, ...(doc.branding || {}) },
    contact: { ...defaults.contact, ...(doc.contact || {}) },
  };
}

// Public branding+contact for unauthenticated screens (login shell, boot
// splash) and the poster designer preview. Nothing sensitive lives here —
// it is the same block printed on shared invoices/receipts.
router.get("/branding", async (_req, res, next) => {
  try {
    let doc = await Settings.findOne({ key: "default" }).lean();
    if (!doc) {
      doc = (await Settings.create({ key: "default" })).toObject();
    }
    return res.status(200).json({
      data: {
        branding: doc.branding || {},
        contact: doc.contact || {},
      },
    });
  } catch (err) {
    return next(err);
  }
});

// Public image route for locally-stored branding (Cloudinary URLs are used
// directly). Restricted to the branding/ folder — no path traversal.
// Registered BEFORE requireAuth so <img> tags can load it without a token.
router.get("/branding/image", async (req, res, next) => {
  try {
    const rel = String(req.query.path || "");
    if (!rel.startsWith("branding/") || rel.includes("..")) {
      return next(new AppError("Invalid branding path", 400, "VALIDATION_ERROR"));
    }
    const base = path.resolve(storageConfig.localUploadDir);
    const target = path.resolve(base, rel);
    if (!target.startsWith(base + path.sep)) {
      return next(new AppError("Invalid branding path", 400, "VALIDATION_ERROR"));
    }
    const buffer = await fsp.readFile(target);
    const ext = (target.split(".").pop() || "png").toLowerCase();
    const types = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      svg: "image/svg+xml",
    };
    res.set("Content-Type", types[ext] || "application/octet-stream");
    res.set("Cache-Control", "public, max-age=86400");
    return res.status(200).send(buffer);
  } catch (err) {
    if (err.code === "ENOENT") {
      return next(new AppError("Branding image not found", 404, "NOT_FOUND"));
    }
    return next(err);
  }
});

router.use(requireAuth);

router.get(
  "/",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (_req, res, next) => {
    try {
      let doc = await Settings.findOne({ key: "default" }).lean();
      if (!doc) {
        doc = (await Settings.create({ key: "default" })).toObject();
      }
      return res.status(200).json({ data: withPaymentDefaults(doc) });
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  "/",
  requireRoles("ADMIN"),
  validate({ body: updateSettingsSchema }),
  async (req, res, next) => {
    try {
      const beforeDoc = await Settings.findOne({ key: "default" }).lean();
      // Deep-merge the payment block so a partial payload never wipes
      // methods or banks the admin did not send.
      const { paymentMethods, branding, contact, ...rest } = req.body;
      const setPayload = { ...rest, updatedBy: req.user._id };
      if (branding) {
        const current = beforeDoc?.branding || {};
        setPayload.branding = { ...current, ...branding };
      }
      if (contact) {
        const current = beforeDoc?.contact || {};
        setPayload.contact = { ...current, ...contact };
      }
      if (paymentMethods) {
        const current = beforeDoc?.paymentMethods || {};
        setPayload.paymentMethods = {
          ...current,
          ...paymentMethods,
          airtelMoney: {
            ...(current.airtelMoney || {}),
            ...(paymentMethods.airtelMoney || {}),
          },
          mpamba: {
            ...(current.mpamba || {}),
            ...(paymentMethods.mpamba || {}),
          },
          cash: {
            ...(current.cash || {}),
            ...(paymentMethods.cash || {}),
          },
          banks: (
            paymentMethods.banks !== undefined
              ? paymentMethods.banks
              : current.banks || []
          ).filter(
            (b) =>
              String(b?.bankName || "").trim() ||
              String(b?.accountNumber || "").trim(),
          ),
        };
      }
      const updated = await Settings.findOneAndUpdate(
        { key: "default" },
        { $set: setPayload },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();

      await writeAuditLog({
        userId: req.user._id,
        action: "SETTINGS_UPDATED",
        entityType: "SETTINGS",
        entityId: updated._id,
        before: beforeDoc,
        after: updated,
        req,
      });

      return res.status(200).json({ data: withPaymentDefaults(updated) });
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Branding uploads: logos/signature stored on Cloudinary (or local disk when
// the keys are missing) and referenced from Settings.branding everywhere else.
// ---------------------------------------------------------------------------
router.post(
  "/branding",
  requireRoles("ADMIN"),
  runBrandingUpload,
  async (req, res, next) => {
    try {
      if (!req.file) {
        return next(new AppError("No file supplied", 400, "VALIDATION_ERROR"));
      }
      const slot = String(req.body.slot || "");
      const mapping = BRANDING_SLOTS[slot];
      if (!mapping) {
        return next(
          new AppError(
            `Unknown branding slot — use one of: ${Object.keys(BRANDING_SLOTS).join(", ")}`,
            400,
            "VALIDATION_ERROR",
          ),
        );
      }

      const beforeDoc = await Settings.findOne({ key: "default" }).lean();
      const stored = await uploadBuffer({
        buffer: req.file.buffer,
        folder: "branding",
        fileName: `${slot}_${req.file.originalname || "logo"}`,
        mimeType: req.file.mimetype,
      });

      // Local disk has no static server for uploads: rewrite the URL to the
      // public branding-image route below so <img>/PDF fetches still work.
      let url = stored.url;
      if (stored.storageProvider === "LOCAL") {
        url = `/api/v1/settings/branding/image?path=${encodeURIComponent(stored.publicId)}`;
      }

      const setPayload = {
        updatedBy: req.user._id,
        [`branding.${mapping.urlField}`]: url,
        [`branding.${mapping.idField}`]: stored.publicId,
      };
      const updated = await Settings.findOneAndUpdate(
        { key: "default" },
        { $set: setPayload },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).lean();

      await writeAuditLog({
        userId: req.user._id,
        action: "BRANDING_UPDATED",
        entityType: "SETTINGS",
        entityId: updated._id,
        before: beforeDoc?.branding || null,
        after: updated.branding,
        req,
      });

      return res.status(200).json({
        data: {
          slot,
          url,
          publicId: stored.publicId,
          branding: updated.branding,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

module.exports = router;
