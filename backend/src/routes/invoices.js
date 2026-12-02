// Invoices: sharing a generated invoice PDF with the customer on WhatsApp,
// plus the amount-due statement (snapshot of everything owed as of today).
// Generation lives in the payments route; this file sends and tracks.
const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const { validate } = require("../middleware/validate");
const { AppError } = require("../middleware/errors");
const Document = require("../models/Document");
const Customer = require("../models/Customer");
const Payment = require("../models/Payment");
const Settings = require("../models/Settings");
const { normalizePhone } = require("../utils/phone");
const { canSendChannel } = require("../services/messaging/optin");
const { readDocument } = require("../services/files/storage");
const whatsapp = require("../services/whatsapp/client");
const { buildWhatsAppLink } = require("../services/whatsapp/link");
const waConfig = require("../config/whatsapp");
const { writeAuditLog } = require("../utils/audit");
const logger = require("../lib/logger");
const { getAmountDue } = require("../services/amountDue");
const { sendMail } = require("../lib/mailer");
const {
  generateAmountDuePdfBuffer,
} = require("../services/exports/amountDuePdf");
const { buildInvoiceShareTexts } = require("../services/shareTexts");

const router = express.Router();

const shareSchema = z.object({
  phone: z.string().trim().max(30).optional().default(""),
  force: z.boolean().optional().default(false),
  // The portal shows the prefilled text before sending and lets staff edit
  // it — the edited version goes out when provided.
  message: z.string().trim().max(2000).optional().default(""),
});

// Manual broken-chairs inputs (typed in the Amount-due dialog): qty >= 1
// includes the section, otherwise the statement stays a plain amount due.
const brokenFields = {
  brokenQty: z.coerce.number().int().min(0).max(10000).optional().default(0),
  brokenPrice: z.coerce
    .number()
    .int()
    .min(0)
    .max(100000000)
    .optional()
    .default(0),
  settlement: z.enum(["PAYS", "REPLACES"]).optional().default("PAYS"),
};

const amountDueQuerySchema = z.object(brokenFields);

const amountDueShareSchema = z.object({
  phone: z.string().trim().max(30).optional().default(""),
  // The portal shows the prefilled text before sending and lets staff edit
  // it — the edited version goes out when provided.
  message: z.string().trim().max(2000).optional().default(""),
  ...brokenFields,
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const amountDueEmailSchema = z.object({
  // Empty = use the customer's email on file.
  to: z.string().trim().max(200).optional().default(""),
  // The dialog lets staff edit the subject/body — the edited versions go out.
  subject: z.string().trim().max(300).optional().default(""),
  body: z.string().trim().max(5000).optional().default(""),
  ...brokenFields,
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
  const number =
    String(doc.title || "")
      .split("·")[0]
      .trim() || "invoice";
  return `${number.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf`;
}

function sharePayload({
  delivered,
  reason = "",
  phone,
  error = "",
  waLink = "",
  alreadyShared = false,
  sharedAt = null,
  providerMessageId = null,
  message = "",
  emailSubject = "",
  emailBody = "",
  emailLink = "",
  emailTo = "",
}) {
  return {
    delivered,
    reason,
    phone,
    error,
    waLink,
    alreadyShared,
    sharedAt,
    providerMessageId,
    message,
    emailSubject,
    emailBody,
    emailLink,
    emailTo,
  };
}

// ---------------------------------------------------------------------------
// Amount due — statement of account as of today (PDF + prefilled sharing)
// ---------------------------------------------------------------------------

router.get(
  "/amount-due/:customerId",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  validate({ query: amountDueQuerySchema }),
  async (req, res, next) => {
    try {
      const data = await getAmountDue(req.params.customerId, req.query);
      if (!data) {
        return next(new AppError("Customer not found", 404, "NOT_FOUND"));
      }
      return res.status(200).json({ data });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  "/amount-due/:customerId/pdf",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  validate({ query: amountDueQuerySchema }),
  async (req, res, next) => {
    try {
      const data = await getAmountDue(req.params.customerId, req.query);
      if (!data) {
        return next(new AppError("Customer not found", 404, "NOT_FOUND"));
      }
      const buffer = await generateAmountDuePdfBuffer(data);
      res.set("Content-Type", "application/pdf");
      res.set(
        "Content-Disposition",
        `inline; filename="AmountDue_${data.customer.code}_${data.asOf}.pdf"`,
      );
      return res.status(200).send(buffer);
    } catch (err) {
      return next(err);
    }
  },
);

// Send the amount-due PDF on WhatsApp. Always 200 with the prefilled
// message + wa.me / mailto links so the portal can show and copy them.
router.post(
  "/amount-due/:customerId/share",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: amountDueShareSchema }),
  async (req, res, next) => {
    let phone = "";
    let waLink = "";
    let message = "";
    let emailSubject = "";
    let emailBody = "";
    let emailLink = "";
    let emailTo = "";
    try {
      const data = await getAmountDue(req.params.customerId, req.body);
      if (!data) {
        return next(new AppError("Customer not found", 404, "NOT_FOUND"));
      }

      message = (req.body.message || "").trim() || data.message;
      emailSubject = data.emailSubject;
      emailBody = data.emailBody;
      emailLink = data.emailLink;
      emailTo = data.customer.email || "";

      if (req.body.phone) {
        phone = normalizePhone(req.body.phone);
        if (!phone) {
          return next(
            new AppError(
              "That phone number is not valid",
              400,
              "VALIDATION_ERROR",
            ),
          );
        }
      } else {
        phone = data.phone || "";
      }
      if (!phone) {
        return next(
          new AppError(
            "No phone number available for this customer",
            400,
            "VALIDATION_ERROR",
          ),
        );
      }
      waLink = buildWhatsAppLink(phone, message);

      // Respect an explicit WhatsApp opt-out on the matching contact.
      const customer = await Customer.findById(data.customer._id).lean();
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
              message,
              emailSubject,
              emailBody,
              emailLink,
              emailTo,
            }),
          });
        }
      }

      if (waConfig.mode === "off") {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "WHATSAPP_DISABLED",
            phone,
            waLink,
            message,
            emailSubject,
            emailBody,
            emailLink,
            emailTo,
          }),
        });
      }
      if (waConfig.mode !== "auto") {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "LINK_MODE",
            phone,
            waLink,
            message,
            emailSubject,
            emailBody,
            emailLink,
            emailTo,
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
            message,
            emailSubject,
            emailBody,
            emailLink,
            emailTo,
          }),
        });
      }

      const buffer = await generateAmountDuePdfBuffer(data);
      const sent = await whatsapp.sendDocumentBuffer(phone, {
        buffer,
        mimeType: "application/pdf",
        filename: `AmountDue_${data.customer.code}_${data.asOf}.pdf`,
      });

      const sharedAt = new Date();
      await writeAuditLog({
        userId: req.user._id,
        action: "AMOUNT_DUE_SHARED",
        entityType: "CUSTOMER",
        entityId: data.customer._id,
        after: {
          phone,
          channel: "WHATSAPP",
          amountDue: data.amountDue,
          asOf: data.asOf,
        },
        req,
      });

      return res.status(200).json({
        data: sharePayload({
          delivered: true,
          phone,
          sharedAt,
          providerMessageId: sent.providerMessageId,
          waLink,
          message,
          emailSubject,
          emailBody,
          emailLink,
        }),
      });
    } catch (err) {
      logger.warn("Amount-due WhatsApp share failed", { message: err.message });
      return res.status(200).json({
        data: sharePayload({
          delivered: false,
          reason: "SEND_FAILED",
          phone,
          error: err.message,
          waLink,
          message,
          emailSubject,
          emailBody,
          emailLink,
        }),
      });
    }
  },
);

// Email the amount-due statement WITH the PDF attached (same document the
// dialog previews, including the broken-chairs choice).
router.post(
  "/amount-due/:customerId/email",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: amountDueEmailSchema }),
  async (req, res, next) => {
    try {
      const data = await getAmountDue(req.params.customerId, req.body);
      if (!data) {
        return next(new AppError("Customer not found", 404, "NOT_FOUND"));
      }

      const to = (req.body.to || data.customer.email || "").trim();
      if (!to || !EMAIL_RE.test(to)) {
        return next(
          new AppError(
            "No valid email address — type one in the dialog or add it to the customer",
            400,
            "VALIDATION_ERROR",
          ),
        );
      }

      const subject = req.body.subject || data.emailSubject;
      const text = req.body.body || data.emailBody;
      const buffer = await generateAmountDuePdfBuffer(data);
      const filename = `AmountDue_${data.customer.code}_${data.asOf}.pdf`;

      const result = await sendMail({
        to,
        subject,
        text,
        attachments: [
          { filename, content: buffer, contentType: "application/pdf" },
        ],
      });

      if (result.mode === "smtp") {
        await writeAuditLog({
          userId: req.user._id,
          action: "AMOUNT_DUE_SHARED",
          entityType: "CUSTOMER",
          entityId: data.customer._id,
          after: {
            email: to,
            channel: "EMAIL",
            amountDue: data.amountDue,
            total: data.total,
            asOf: data.asOf,
          },
          req,
        });
      }

      return res.status(200).json({
        data: { delivered: result.mode === "smtp", mode: result.mode, to },
      });
    } catch (err) {
      logger.warn("Amount-due email failed", { message: err.message });
      return next(
        new AppError(
          `Email could not be sent: ${err.message}`,
          502,
          "EMAIL_FAILED",
        ),
      );
    }
  },
);
// ---------------------------------------------------------------------------
// Invoice sharing
// ---------------------------------------------------------------------------

router.post(
  "/:documentId/share",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: shareSchema }),
  async (req, res, next) => {
    let phone = "";
    let waLink = "";
    let message = "";
    let emailSubject = "";
    let emailBody = "";
    let emailLink = "";
    let emailTo = "";
    // Prefilled texts travel with every response so the portal can show and
    // copy them (and rebuild wa.me / mailto links after an edit).
    const common = () => ({
      phone,
      waLink,
      message,
      emailSubject,
      emailBody,
      emailLink,
      emailTo,
    });
    try {
      const doc = await Document.findById(req.params.documentId).lean();
      if (!doc) {
        return next(new AppError("Invoice not found", 404, "NOT_FOUND"));
      }
      if (doc.kind !== "INVOICE") {
        return next(
          new AppError("Only invoices can be shared", 400, "VALIDATION_ERROR"),
        );
      }

      const customer = doc.customerId
        ? await Customer.findById(doc.customerId).lean()
        : null;
      const payment = doc.paymentId
        ? await Payment.findById(doc.paymentId).lean()
        : null;

      const invoiceNumber = String(doc.title || "")
        .split("·")[0]
        .trim();
      const settings = await Settings.findOne({ key: "default" }).lean();
      const texts = buildInvoiceShareTexts({
        customer,
        payment,
        invoiceNumber,
        businessName: settings?.businessName || undefined,
      });
      message = (req.body.message || "").trim() || texts.message;
      emailSubject = texts.emailSubject;
      emailBody = texts.emailBody;
      emailLink = texts.emailLink;
      emailTo = customer?.email || "";

      // Phone priority: explicit choice → payer phone on the payment →
      // the customer's primary contact → first contact.
      if (req.body.phone) {
        phone = normalizePhone(req.body.phone);
        if (!phone) {
          return next(
            new AppError(
              "That phone number is not valid",
              400,
              "VALIDATION_ERROR",
            ),
          );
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
          new AppError(
            "No phone number available for this invoice",
            400,
            "VALIDATION_ERROR",
          ),
        );
      }

      waLink = buildWhatsAppLink(phone, message);

      // Respect an explicit WhatsApp opt-out on the matching contact.
      const contact = pickContact(customer, phone);
      if (contact && contactPhone(contact) === phone) {
        const gate = canSendChannel(contact, "WHATSAPP");
        if (!gate.allowed) {
          return res.status(200).json({
            data: sharePayload({
              delivered: false,
              reason: gate.reason,
              ...common(),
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
            sharedAt: doc.sharedAt,
            ...common(),
          }),
        });
      }

      if (waConfig.mode === "off") {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "WHATSAPP_DISABLED",
            ...common(),
          }),
        });
      }
      if (waConfig.mode !== "auto") {
        // link mode: nothing is sent from here — hand back the wa.me link.
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "LINK_MODE",
            ...common(),
          }),
        });
      }
      if (!whatsapp.isConfigured()) {
        return res.status(200).json({
          data: sharePayload({
            delivered: false,
            reason: "WHATSAPP_NOT_CONFIGURED",
            ...common(),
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
          sharedAt,
          providerMessageId: sent.providerMessageId,
          ...common(),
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
          error: err.message,
          ...common(),
        }),
      });
    }
  },
);

module.exports = router;
