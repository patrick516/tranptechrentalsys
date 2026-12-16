// TranpTech Systems routes (/api/v1/systems): clients, jobs, payments,
// quotations, invoices, receipts, balance and dashboard.
const express = require("express");
const { z } = require("zod");
const { requireAuth } = require("../middleware/auth");
const { requireRoles } = require("../middleware/roles");
const { validate } = require("../middleware/validate");
const { AppError } = require("../middleware/errors");
const SystemClient = require("../models/SystemClient");
const SystemJob = require("../models/SystemJob");
const SystemPayment = require("../models/SystemPayment");
const Document = require("../models/Document");
const Settings = require("../models/Settings");
const { generateSequentialCode } = require("../utils/generateId");
const { toBusinessDate } = require("../utils/dates");
const { writeAuditLog } = require("../utils/audit");
const {
  createQuotationForJob,
  createInvoiceForJob,
  createReceiptForSystemPayment,
  getSystemsBalance,
} = require("../services/systems/documents");
const { appreciationFor } = require("../services/systems/appreciation");
const { readDocument } = require("../services/files/storage");
const { extensionFor } = require("../services/files/folders");
const logger = require("../lib/logger");

const router = express.Router();

const phoneRegex = /^\+?[0-9\s\-()]{7,20}$/;

const createClientSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().regex(phoneRegex, "Enter a valid phone number"),
  location: z.string().trim().max(200).default(""),
  email: z.string().trim().max(120).default(""),
  type: z
    .enum(["INDIVIDUAL", "BUSINESS", "SCHOOL", "CHURCH", "NGO", "OTHER"])
    .default("BUSINESS"),
  notes: z.string().trim().max(2000).default(""),
});

const updateClientSchema = createClientSchema.partial();

const createJobSchema = z.object({
  clientId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).default(""),
  quotedAmount: z.number().int().nonnegative(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .default(""),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .default(""),
  notes: z.string().trim().max(2000).default(""),
});

const updateJobSchema = createJobSchema
  .omit({ clientId: true })
  .partial()
  .extend({
    quotedAmount: z.number().int().nonnegative().optional(),
  });

const jobStatusSchema = z.object({
  status: z.enum(["QUOTED", "IN_PROGRESS", "COMPLETED", "BILLED", "CANCELLED"]),
});

const clientStatusSchema = z.object({
  status: z.enum(["ACTIVE", "ARCHIVED"]),
});

const createSystemPaymentSchema = z.object({
  amount: z.number().int().positive(),
  paidDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  method: z.enum(["AIRTEL_MONEY", "MPAMBA", "CASH", "BANK", "OTHER"]),
  reference: z.string().trim().max(120).default(""),
  payerName: z.string().trim().max(120).default(""),
  payerPhone: z.string().trim().max(30).default(""),
});

const voidPaymentSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

router.use(requireAuth);

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------
router.get(
  "/clients",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.status && ["ACTIVE", "ARCHIVED"].includes(req.query.status)) {
        filter.status = req.query.status;
      } else if (req.query.includeArchived !== "true") {
        filter.status = "ACTIVE";
      }
      if (req.query.q) {
        const q = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.$or = [
          { name: new RegExp(q, "i") },
          { phone: new RegExp(q, "i") },
          { location: new RegExp(q, "i") },
          { code: new RegExp(q, "i") },
        ];
      }
      const items = await SystemClient.find(filter)
        .sort({ createdAt: -1 })
        .lean();

      // Attach per-client balance rollups in one query each is fine at this
      // scale; keep it simple and correct.
      const withBalances = await Promise.all(
        items.map(async (c) => {
          const bal = await getSystemsBalance({ clientId: c._id });
          return { ...c, balance: bal };
        }),
      );
      return res.status(200).json({ data: withBalances });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/clients",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: createClientSchema }),
  async (req, res, next) => {
    try {
      const code = await generateSequentialCode(SystemClient, "SC");
      const client = await SystemClient.create({
        ...req.body,
        code,
        createdBy: req.user._id,
      });
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_CLIENT_CREATED",
        entityType: "SYSTEM_CLIENT",
        entityId: client._id,
        after: { code, name: client.name, phone: client.phone },
        req,
      });
      return res.status(201).json({ data: client });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  "/clients/:id",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const client = await SystemClient.findById(req.params.id).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }
      const [jobs, balance] = await Promise.all([
        SystemJob.find({ clientId: client._id }).sort({ createdAt: -1 }).lean(),
        getSystemsBalance({ clientId: client._id }),
      ]);
      return res.status(200).json({ data: { ...client, jobs, balance } });
    } catch (err) {
      return next(err);
    }
  },
);

router.patch(
  "/clients/:id",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: updateClientSchema }),
  async (req, res, next) => {
    try {
      const client = await SystemClient.findByIdAndUpdate(
        req.params.id,
        { $set: req.body },
        { new: true, runValidators: true },
      ).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_CLIENT_UPDATED",
        entityType: "SYSTEM_CLIENT",
        entityId: client._id,
        after: req.body,
        req,
      });
      return res.status(200).json({ data: client });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/clients/:id/status",
  requireRoles("ADMIN"),
  validate({ body: clientStatusSchema }),
  async (req, res, next) => {
    try {
      const client = await SystemClient.findByIdAndUpdate(
        req.params.id,
        {
          $set: {
            status: req.body.status,
            archivedAt: req.body.status === "ARCHIVED" ? new Date() : null,
          },
        },
        { new: true },
      ).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_CLIENT_STATUS",
        entityType: "SYSTEM_CLIENT",
        entityId: client._id,
        after: { status: client.status },
        req,
      });
      return res.status(200).json({ data: client });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  "/clients/:id/balance",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const client = await SystemClient.findById(req.params.id).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }
      const balance = await getSystemsBalance({ clientId: client._id });
      return res.status(200).json({ data: balance });
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------
router.get(
  "/jobs",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.clientId) filter.clientId = req.query.clientId;
      if (
        req.query.status &&
        ["QUOTED", "IN_PROGRESS", "COMPLETED", "BILLED", "CANCELLED"].includes(
          req.query.status,
        )
      ) {
        filter.status = req.query.status;
      }
      if (req.query.q) {
        const q = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.$or = [
          { title: new RegExp(q, "i") },
          { code: new RegExp(q, "i") },
          { description: new RegExp(q, "i") },
        ];
      }
      const items = await SystemJob.find(filter)
        .populate("clientId", "code name phone location")
        .sort({ createdAt: -1 })
        .lean();

      // Roll up paid/balance per job.
      const jobIds = items.map((j) => j._id);
      const payments = await SystemPayment.find({
        jobId: { $in: jobIds },
        status: "CONFIRMED",
      }).lean();
      const paidByJob = {};
      for (const p of payments) {
        const key = String(p.jobId);
        paidByJob[key] = (paidByJob[key] || 0) + Number(p.amount || 0);
      }
      const data = items.map((j) => {
        const paid = paidByJob[String(j._id)] || 0;
        return {
          ...j,
          paid,
          remaining: Math.max(0, Number(j.quotedAmount || 0) - paid),
        };
      });
      return res.status(200).json({ data });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/jobs",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: createJobSchema }),
  async (req, res, next) => {
    try {
      const client = await SystemClient.findById(req.body.clientId).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }
      const code = await generateSequentialCode(SystemJob, "JOB");
      const job = await SystemJob.create({
        ...req.body,
        code,
        status: "QUOTED",
        createdBy: req.user._id,
      });
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_JOB_CREATED",
        entityType: "SYSTEM_JOB",
        entityId: job._id,
        after: { code, title: job.title, quotedAmount: job.quotedAmount },
        req,
      });
      return res.status(201).json({ data: job });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  "/jobs/:id",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findById(req.params.id)
        .populate("clientId")
        .lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const [payments, documents, balance] = await Promise.all([
        SystemPayment.find({ jobId: job._id })
          .sort({ paidDate: -1, createdAt: -1 })
          .lean(),
        Document.find({ systemJobId: job._id }).sort({ createdAt: -1 }).lean(),
        getSystemsBalance({ clientId: job.clientId?._id || job.clientId, jobId: job._id }),
      ]);
      const paid = payments
        .filter((p) => p.status === "CONFIRMED")
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      return res.status(200).json({
        data: {
          ...job,
          payments,
          documents,
          paid,
          remaining: Math.max(0, Number(job.quotedAmount || 0) - paid),
          balance,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.patch(
  "/jobs/:id",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: updateJobSchema }),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findByIdAndUpdate(
        req.params.id,
        { $set: req.body },
        { new: true, runValidators: true },
      ).lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_JOB_UPDATED",
        entityType: "SYSTEM_JOB",
        entityId: job._id,
        after: req.body,
        req,
      });
      return res.status(200).json({ data: job });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/jobs/:id/status",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: jobStatusSchema }),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findById(req.params.id);
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const allowed = {
        QUOTED: ["IN_PROGRESS", "CANCELLED"],
        IN_PROGRESS: ["COMPLETED", "CANCELLED"],
        COMPLETED: ["BILLED", "IN_PROGRESS", "CANCELLED"],
        BILLED: ["COMPLETED"],
        CANCELLED: ["QUOTED"],
      };
      if (!(allowed[job.status] || []).includes(req.body.status)) {
        return next(
          new AppError(
            `Cannot move job from ${job.status} to ${req.body.status}`,
            400,
            "INVALID_TRANSITION",
          ),
        );
      }
      const set = { status: req.body.status };
      if (req.body.status === "COMPLETED" && !job.completedDate) {
        set.completedDate = toBusinessDate();
      }
      job.set(set);
      await job.save();
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_JOB_STATUS",
        entityType: "SYSTEM_JOB",
        entityId: job._id,
        before: { status: job.status },
        after: { status: req.body.status },
        req,
      });
      return res.status(200).json({ data: job });
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Documents: quotation + invoice generation
// ---------------------------------------------------------------------------
router.post(
  "/jobs/:id/quotation",
  requireRoles("ADMIN", "STAFF"),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findById(req.params.id).lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const client = await SystemClient.findById(job.clientId).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }

      const result = await createQuotationForJob({
        job,
        client,
        userId: req.user._id,
      });
      if (!job.quotationNo) {
        await SystemJob.findByIdAndUpdate(job._id, {
          $set: { quotationNo: result.number },
        });
      }
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_QUOTATION_GENERATED",
        entityType: "SYSTEM_JOB",
        entityId: job._id,
        after: { quotationNo: result.number },
        req,
      });
      return res.status(201).json({ data: result });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/jobs/:id/invoice",
  requireRoles("ADMIN", "STAFF"),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findById(req.params.id).lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const client = await SystemClient.findById(job.clientId).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }

      const result = await createInvoiceForJob({
        job,
        client,
        userId: req.user._id,
      });
      const update = {};
      if (!job.invoiceNo) update.invoiceNo = result.number;
      // First invoice moves a completed/quoted job into BILLED.
      if (["QUOTED", "IN_PROGRESS", "COMPLETED"].includes(job.status)) {
        update.status = "BILLED";
      }
      if (Object.keys(update).length) {
        await SystemJob.findByIdAndUpdate(job._id, { $set: update });
      }
      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_INVOICE_GENERATED",
        entityType: "SYSTEM_JOB",
        entityId: job._id,
        after: { invoiceNo: result.number },
        req,
      });
      return res.status(201).json({ data: result });
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Payments: record (auto receipt), list, void
// ---------------------------------------------------------------------------
router.get(
  "/payments",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const filter = {};
      if (req.query.jobId) filter.jobId = req.query.jobId;
      if (req.query.clientId) filter.clientId = req.query.clientId;
      if (
        req.query.status &&
        ["CONFIRMED", "VOID"].includes(req.query.status)
      ) {
        filter.status = req.query.status;
      }
      const items = await SystemPayment.find(filter)
        .populate("jobId", "code title quotedAmount")
        .populate("clientId", "code name phone")
        .sort({ paidDate: -1, createdAt: -1 })
        .lean();
      return res.status(200).json({ data: items });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/jobs/:id/payments",
  requireRoles("ADMIN", "STAFF"),
  validate({ body: createSystemPaymentSchema }),
  async (req, res, next) => {
    try {
      const job = await SystemJob.findById(req.params.id).lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const client = await SystemClient.findById(job.clientId).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }

      const paidDate = req.body.paidDate || toBusinessDate();
      const payment = await SystemPayment.create({
        ...req.body,
        paidDate,
        jobId: job._id,
        clientId: client._id,
        status: "CONFIRMED",
        createdBy: req.user._id,
      });

      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_PAYMENT_RECORDED",
        entityType: "SYSTEM_PAYMENT",
        entityId: payment._id,
        after: {
          jobId: job._id,
          amount: payment.amount,
          method: payment.method,
          paidDate,
        },
        req,
      });

      // Every payment gets a receipt PDF — failure never loses the payment.
      let receipt = null;
      let receiptError = null;
      try {
        receipt = await createReceiptForSystemPayment({
          payment,
          job,
          client,
          userId: req.user._id,
        });
        if (receipt?.number && !payment.receiptNo) {
          payment.receiptNo = receipt.number;
          await payment.save();
          receipt.number = payment.receiptNo;
        }
      } catch (rcErr) {
        receiptError = rcErr.message || "Receipt could not be generated";
        logger.error("System receipt generation failed", {
          paymentId: String(payment._id),
          message: rcErr.message,
        });
      }

      // Balance + appreciation after this payment (for the UI banner).
      const payments = await SystemPayment.find({
        jobId: job._id,
        status: "CONFIRMED",
      }).lean();
      const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
      const charged = Number(job.quotedAmount || 0);
      const appreciation = appreciationFor({ charged, paid });

      return res.status(201).json({
        data: payment,
        receipt,
        receiptError,
        balance: {
          charged,
          paid,
          remaining: Math.max(0, charged - paid),
          appreciation,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  "/payments/:id/void",
  requireRoles("ADMIN"),
  validate({ body: voidPaymentSchema }),
  async (req, res, next) => {
    try {
      const payment = await SystemPayment.findById(req.params.id);
      if (!payment) {
        return next(new AppError("Payment not found", 404, "NOT_FOUND"));
      }
      if (payment.status === "VOID") {
        return next(
          new AppError("Payment is already voided", 400, "INVALID_TRANSITION"),
        );
      }
      payment.status = "VOID";
      payment.voidReason = req.body.reason;
      payment.voidedBy = req.user._id;
      await payment.save();

      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_PAYMENT_VOIDED",
        entityType: "SYSTEM_PAYMENT",
        entityId: payment._id,
        after: { status: "VOID", reason: req.body.reason },
        req,
      });
      return res.status(200).json({ data: payment });
    } catch (err) {
      return next(err);
    }
  },
);

// Regenerate the receipt for a confirmed payment whose PDF failed to
// generate (or was deleted). Idempotent — when a receipt document already
// exists for the payment it is returned instead of duplicated.
router.post(
  "/payments/:id/receipt",
  requireRoles("ADMIN", "STAFF"),
  async (req, res, next) => {
    try {
      const payment = await SystemPayment.findById(req.params.id);
      if (!payment) {
        return next(new AppError("Payment not found", 404, "NOT_FOUND"));
      }
      if (payment.status !== "CONFIRMED") {
        return next(
          new AppError(
            "Only confirmed payments have receipts",
            400,
            "INVALID_TRANSITION",
          ),
        );
      }
      const job = await SystemJob.findById(payment.jobId).lean();
      if (!job) {
        return next(new AppError("Job not found", 404, "NOT_FOUND"));
      }
      const client = await SystemClient.findById(job.clientId).lean();
      if (!client) {
        return next(new AppError("Client not found", 404, "NOT_FOUND"));
      }

      const existing = await Document.findOne({
        systemPaymentId: payment._id,
        kind: "RECEIPT",
      }).lean();
      if (existing) {
        // Heal a payment that has a document but lost its number, then
        // return the filed receipt as-is.
        if (!payment.receiptNo) {
          payment.receiptNo = String(existing.title).split(" · ")[0].trim();
          await payment.save();
        }
        return res.status(200).json({
          data: payment,
          receipt: {
            id: String(existing._id),
            number: payment.receiptNo,
            title: existing.title,
            url: existing.url,
          },
        });
      }

      const receipt = await createReceiptForSystemPayment({
        payment,
        job,
        client,
        userId: req.user._id,
      });
      if (!payment.receiptNo) {
        payment.receiptNo = receipt.number;
        await payment.save();
        receipt.number = payment.receiptNo;
      }

      await writeAuditLog({
        userId: req.user._id,
        action: "SYSTEM_RECEIPT_REGENERATED",
        entityType: "SYSTEM_PAYMENT",
        entityId: payment._id,
        after: { receiptNo: payment.receiptNo },
        req,
      });
      return res.status(201).json({ data: payment, receipt });
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Document content (quotation / invoice / receipt PDFs)
// ---------------------------------------------------------------------------
router.get(
  "/documents/:id/content",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (req, res, next) => {
    try {
      const doc = await Document.findById(req.params.id).lean();
      if (!doc || !doc.systemJobId) {
        return next(new AppError("Document not found", 404, "NOT_FOUND"));
      }
      const { buffer, mimeType, fileName } = await readDocument(doc);
      const ext = extensionFor(fileName, mimeType);
      const safeName = `${String(doc.title || "file").replace(/[^a-zA-Z0-9._ -]/g, "_")}.${ext}`;
      res.set("Content-Type", mimeType);
      res.set("X-Content-Type-Options", "nosniff");
      res.set("Content-Disposition", `inline; filename="${safeName}"`);
      return res.status(200).send(buffer);
    } catch (err) {
      return next(err);
    }
  },
);

// ---------------------------------------------------------------------------
// Dashboard KPIs
// ---------------------------------------------------------------------------
router.get(
  "/dashboard",
  requireRoles("ADMIN", "STAFF", "VIEWER"),
  async (_req, res, next) => {
    try {
      const [clients, jobs, payments] = await Promise.all([
        SystemClient.countDocuments({ status: "ACTIVE" }),
        SystemJob.find().lean(),
        SystemPayment.find({ status: "CONFIRMED" }).lean(),
      ]);

      const charged = jobs
        .filter((j) => j.status !== "CANCELLED")
        .reduce((s, j) => s + Number(j.quotedAmount || 0), 0);
      const collected = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
      const outstanding = Math.max(0, charged - collected);

      const byStatus = {};
      for (const j of jobs) {
        byStatus[j.status] = (byStatus[j.status] || 0) + 1;
      }

      const appreciation = appreciationFor({ charged, paid: collected });

      return res.status(200).json({
        data: {
          clients,
          jobs: jobs.length,
          charged,
          collected,
          outstanding,
          byStatus,
          appreciation,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

module.exports = router;
