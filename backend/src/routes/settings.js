// Business settings read and update routes (/api/v1/settings)
const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const { validate } = require("../middleware/validate");
const Settings = require("../models/Settings");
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
});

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
  };
}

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
      const { paymentMethods, ...rest } = req.body;
      const setPayload = { ...rest, updatedBy: req.user._id };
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

module.exports = router;
