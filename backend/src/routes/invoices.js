// Invoices: sharing a generated invoice PDF with the customer on WhatsApp.
// Generation lives in the payments route; this file only sends and tracks.
const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const { validate } = require("../middleware/validate");
const { AppError } = require("../middleware/errors");
const Document = require("../models/Document");
const Customer = require("../models/Customer");
const Payment = require("../models/Payment");
const { normalizePhone } = require("../utils/phone");
const { canSendChannel } = require("../services/messaging/optin");
const { readDocument } = require("../services/files/storage");
const whatsapp = require("../services/whatsapp/client");
const { buildWhatsAppLink } = require("../services/whatsapp/link");
const waConfig = require("../config/whatsapp");
const { writeAuditLog } = require("../utils/audit");
const logger = require("../lib/logger");

const router = express.Router();

const shareSchema = z.object({
  phone: z.string().trim().max(30).optional().default(""),
  force: z.boolean().optional().default(false),
});

router.use(requireAuth);

function contactPhone(contact) {
  return normalizePhone(contact?.phone || "");
}

function pickContact(customer, phoneE164) {
  const contacts = customer?.contacts || [];
  if (phoneE164) {
    const exact = contacts.find((c) => contactPhone(c) === phoneE164);
    if (exact) return exact;
  }
  return contacts.find((c) => c.isPrimary) || contacts[0] || null;
}

function invoiceFileName(doc) {
  // title looks like "INV-0001 · MK 20,000 · 2026-11-30"
  const number = String(doc.title || "").split("·")[0].trim() || "invoice";
  return `${number.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
}

function sharePayload({ delivered, reason = "", phone, error = "", waLink = "", alreadyShared = false, sharedAt = null, providerMessageId = null }) {
  return { delivered, reason, phone, error, waLink, alreadyShared, sharedAt, providerMessageId };
}

// POST /invoices/:documentId/share — send the invoice PDF to a phone number.
// Always 200 with `delivered: true/false`: the frontend needs the wa.me
// fallback link when WhatsApp cannot take the file (number not on WhatsApp,
// opt-out, API not configured…).
router.post(
  "/:documentId/share",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: shareSchema }),
  async (req, res, next) => {
    let phone = "";
    let waLink = "";
    try {
      const doc = await Document.findById(req.params.documentId).lean();
      if (!doc) {
        return next(new AppError("Invoice not found", 404, "NOT_FOUND"));
      }
      if (doc.kind !== "INVOICE") {
        return next(new AppError("Only invoices can be shared", 400, "VALIDATION_ERROR"));
      }

      const customer = doc.customerId
        ? await Customer.findById(doc.customerId).lean()
        : null;
      const payment = doc.paymentId
        ? await Payment.findById(doc.paymentId).lean()
        : null;

      // Phone priority: explicit choice → payer phone on the payment →
      // the customer's primary contact → first contact.
      if (req.body.phone) {
        phone = normalizePhone(req.body.phone);
        if (!phone) {
          return next(new AppError("That phone number is not valid", 400, "VALIDATION_ERROR"));
        }
      } else if (payment?.payerPhone) {
        phone = normalizePhone(payment.payerPhone) || "";
      }
      if (!phone && customer) {
        const contact = pickContact(customer, null);
        phone = contactPhone(contact) || "";
      }
      if (!phone) {
        return next(
          new AppError("No phone number available for this invoice", 400, "VALIDATION_ERROR"),
        );
      }

      const waText = `Hello ${customer?.name || "there"}, your invoice ${String(doc.title || "").split("·")[0].trim()} for MK ${Number(payment?.amount || 0).toLocaleString("en-US")} is ready. Thank you.`;
      waLink = buildWhatsAppLink(phone, waText);

      // Respect an explicit WhatsApp opt-out on the matching contact.
      const contact = pickContact(customer, phone);
      if (contact && contactPhone(contact) === phone) {
        const gate = canSendChannel(contact, "WHATSAPP");
        if (!gate.allowed) {
          return res.status(200).json({
            data: sharePayload({
              delivered: false,
              reason: gate.reason,
              phone,
              waLink,
            }),
          });
        }
      }

      // Already shared to this number recently — do not spam; force resends.
      if (!req.body.force && doc.sharedAt && doc.sharedToPhone === phone) {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            alreadyShared: true,
            phone,
            sharedAt: doc.sharedAt,
            waLink,
          }),
        });
      }

      if (waConfig.mode === "off") {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "WHATSAPP_DISABLED",
            phone,
            waLink,
          }),
        });
      }
      if (waConfig.mode !== "auto") {
        // link mode: nothing is sent from here — hand back the wa.me link.
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "LINK_MODE",
            phone,
            waLink,
          }),
        });
      }
      if (!whatsapp.isConfigured()) {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "WHATSAPP_NOT_CONFIGURED",
            phone,
            waLink,
          }),
        });
      }

      const { buffer } = await readDocument(doc);
      const sent = await whatsapp.sendDocumentBuffer(phone, {
        buffer,
        mimeType: doc.mimeType || "application/pdf",
        filename: invoiceFileName(doc),
      });

      const sharedAt = new Date();
      await Document.updateOne(
        { _id: doc._id },
        { $set: { sharedAt, sharedToPhone: phone } },
      );
      await writeAuditLog({
        userId: req.user._id,
        action: "INVOICE_SHARED",
        entityType: "DOCUMENT",
        entityId: doc._id,
        after: { phone, channel: "WHATSAPP", invoiceTitle: doc.title },
        req,
      });

      return res.status(200).json({
        data: sharePayload({
          delivered: true,
          phone,
          sharedAt,
          providerMessageId: sent.providerMessageId,
          waLink,
        }),
      });
    } catch (err) {
      // A send failure is a normal outcome for the UI (number may not be on
      // WhatsApp) — report it with the manual fallback instead of a 500.
      logger.warn("Invoice WhatsApp share failed", { message: err.message });
      return res.status(200).json({
        data: sharePayload({
          delivered: false,
          reason: "SEND_FAILED",
          phone,
          error: err.message,
          waLink,
        }),
      });
    }
  },
);

module.exports = router;
