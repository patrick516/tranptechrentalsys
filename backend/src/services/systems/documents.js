// TranpTech Systems document lifecycle: assign the next QT-/INV-S-/RCT-
// number, render the PDF, store it (Cloudinary or local) and file a Document
// row against the job. Quotations and invoices are generated on demand;
// receipts are generated the moment a payment is recorded.
const Settings = require("../../models/Settings");
const SystemPayment = require("../../models/SystemPayment");
const {
  generateSystemQuotationPdf,
  generateSystemInvoicePdf,
  generateSystemReceiptPdf,
} = require("../exports/systemDocsPdf");
const { generateRentalReceiptPdf } = require("../exports/receiptPdf");
const { uploadBuffer } = require("../files/storage");
const { createDocumentRecord } = require("../files/documents");
const { sanitizeFolder } = require("../files/folders");
const { appreciationFor } = require("./appreciation");
const { calcBalance } = require("../ledger.calc");
const Payment = require("../../models/Payment");
const LedgerEntry = require("../../models/LedgerEntry");
const logger = require("../../lib/logger");

// Atomic $inc so two documents at the same instant never share a number.
async function nextSeq(field, prefix, width = 4) {
  try {
    const settings = await Settings.findOneAndUpdate(
      { key: "default" },
      { $inc: { [field]: 1 } },
      { new: true, upsert: false },
    ).lean();
    const seq = Number(settings?.[field]);
    if (Number.isFinite(seq) && seq > 0) {
      return `${prefix}-${String(seq).padStart(width, "0")}`;
    }
  } catch (err) {
    logger.warn(`${field} sequence failed, using timestamp fallback`, {
      message: err.message,
    });
  }
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}

const nextQuotationNumber = () => nextSeq("systemQuoteSeq", "QT");
const nextSystemInvoiceNumber = () => nextSeq("systemInvoiceSeq", "INV-S");
const nextSystemReceiptNumber = () => nextSeq("systemReceiptSeq", "RCT");
const nextRentalReceiptNumber = () => nextSeq("receiptSeq", "RCT");

function systemFolderPath({ client, kind, date }) {
  const day = String(date || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const code = client?.code || "unknown";
  return sanitizeFolder(`systems/${code}/${month}/${kind}`);
}

async function loadSettings() {
  return (await Settings.findOne({ key: "default" }).lean()) || {};
}

async function storeDocument({
  buffer,
  folder,
  fileName,
  payload,
  userId,
}) {
  const stored = await uploadBuffer({
    buffer,
    folder,
    fileName,
    mimeType: "application/pdf",
  });
  return createDocumentRecord(
    {
      ...payload,
      folder,
      storageProvider: stored.storageProvider,
      publicId: stored.publicId,
      url: stored.url,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
    },
    userId,
  );
}

/**
 * Generates and files the quotation for a job.
 * @returns {Promise<{id, number, title, url}>}
 */
async function createQuotationForJob({ job, client, userId = null }) {
  const settings = await loadSettings();
  const quotationNo = job.quotationNo || (await nextQuotationNumber());

  const buffer = await generateSystemQuotationPdf({
    quotationNo,
    job,
    client,
    settings,
  });

  const folder = systemFolderPath({ client, kind: "QUOTATION" });
  const title = `${quotationNo} · MK ${Number(job.quotedAmount || 0).toLocaleString("en-US")} · ${job.title}`;
  const doc = await storeDocument({
    buffer,
    folder,
    fileName: `${quotationNo}.pdf`,
    payload: {
      systemJobId: job._id,
      kind: "QUOTATION",
      title,
    },
    userId,
  });

  return { id: String(doc._id), number: quotationNo, title, url: doc.url };
}

/**
 * Generates and files the invoice for a job (uses confirmed payments).
 * @returns {Promise<{id, number, title, url, balance, paid}>}
 */
async function createInvoiceForJob({ job, client, userId = null }) {
  const settings = await loadSettings();
  const invoiceNo = job.invoiceNo || (await nextSystemInvoiceNumber());

  const payments = await SystemPayment.find({
    jobId: job._id,
    status: "CONFIRMED",
  })
    .sort({ paidDate: -1, createdAt: -1 })
    .lean();
  const paid = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const balance = Math.max(0, Number(job.quotedAmount || 0) - paid);
  // The invoice is the document that sums every payment, so its thank-you
  // uses the combined total (no thisAmount).
  const appreciation = appreciationFor({
    charged: Number(job.quotedAmount || 0),
    paid,
  });

  const buffer = await generateSystemInvoicePdf({
    invoiceNo,
    job,
    client,
    payments,
    balance,
    appreciation,
    settings,
  });

  const folder = systemFolderPath({ client, kind: "INVOICE" });
  // Title doubles as the download file name — keep the invoice id and the
  // client name in it (INV-S-0010 · Moreen Chistonga · MK … · job).
  const who = client?.name ? ` · ${client.name}` : "";
  const title = `${invoiceNo}${who} · MK ${Number(job.quotedAmount || 0).toLocaleString("en-US")} · ${job.title}`;
  const doc = await storeDocument({
    buffer,
    folder,
    fileName: `${invoiceNo}.pdf`,
    payload: {
      systemJobId: job._id,
      kind: "INVOICE",
      title,
    },
    userId,
  });

  return {
    id: String(doc._id),
    number: invoiceNo,
    title,
    url: doc.url,
    balance,
    paid,
  };
}

/**
 * Generates and files the receipt for a just-recorded Systems payment.
 * Failure never loses the payment — callers catch and report.
 * @returns {Promise<{id, number, title, url, appreciation}>}
 */
async function createReceiptForSystemPayment({
  payment,
  job,
  client,
  userId = null,
}) {
  const settings = await loadSettings();
  const receiptNo = payment.receiptNo || (await nextSystemReceiptNumber());

  const payments = await SystemPayment.find({
    jobId: job._id,
    status: "CONFIRMED",
    _id: { $ne: payment._id },
  }).lean();
  const paidBefore = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const paid = paidBefore + Number(payment.amount || 0);
  const balance = Math.max(0, Number(job.quotedAmount || 0) - paid);
  // thisAmount keeps the receipt's thank-you tied to THIS payment only —
  // the balance still reflects the whole job.
  const appreciation = appreciationFor({
    charged: Number(job.quotedAmount || 0),
    paid,
    thisAmount: Number(payment.amount || 0),
  });

  const buffer = await generateSystemReceiptPdf({
    receiptNo,
    payment,
    job,
    client,
    balance,
    appreciation,
    settings,
  });

  const folder = systemFolderPath({ client, kind: "RECEIPT", date: payment.paidDate });
  const title = `${receiptNo} · MK ${Number(payment.amount || 0).toLocaleString("en-US")} · ${payment.paidDate}`;
  const doc = await storeDocument({
    buffer,
    folder,
    fileName: `${receiptNo}.pdf`,
    payload: {
      systemJobId: job._id,
      systemPaymentId: payment._id,
      kind: "RECEIPT",
      title,
    },
    userId,
  });

  return {
    id: String(doc._id),
    number: receiptNo,
    title,
    url: doc.url,
    appreciation,
    balance,
  };
}

/**
 * Generates and files a rental receipt alongside the existing invoice.
 * @returns {Promise<{id, number, title, url, appreciation}>}
 */
async function createRentalReceiptForPayment({
  payment,
  customer,
  booking = null,
  userId = null,
}) {
  const settings = await loadSettings();
  const receiptNo = await nextRentalReceiptNumber();

  const [entries, payments] = await Promise.all([
    LedgerEntry.find({ customerId: customer._id }).lean(),
    Payment.find({ customerId: customer._id }).lean(),
  ]);
  const balance = calcBalance(entries, payments);
  const charged = balance + Number(payment.amount || 0);
  const appreciation = appreciationFor({
    charged,
    paid: charged - balance,
  });

  const buffer = await generateRentalReceiptPdf({
    receiptNo,
    payment,
    customer,
    booking,
    balance,
    settings,
  });

  const day = String(payment.paidDate || "").slice(0, 10);
  const month = day ? day.slice(0, 7) : new Date().toISOString().slice(0, 7);
  const folder = sanitizeFolder(
    `customers/${customer.code || "unknown"}/${month}/RECEIPT`,
  );
  const title = `${receiptNo} · MK ${Number(payment.amount || 0).toLocaleString("en-US")} · ${payment.paidDate}`;
  const doc = await storeDocument({
    buffer,
    folder,
    fileName: `${receiptNo}.pdf`,
    payload: {
      customerId: customer._id,
      bookingId: payment.bookingId || null,
      paymentId: payment._id,
      kind: "RECEIPT",
      title,
    },
    userId,
  });

  return {
    id: String(doc._id),
    number: receiptNo,
    title,
    url: doc.url,
    appreciation,
  };
}

/**
 * Balance summary for a Systems client (or one job when jobId given):
 * charged, paid, remaining + appreciation tier.
 */
async function getSystemsBalance({ clientId, jobId = null }) {
  const SystemJob = require("../../models/SystemJob");
  const filter = { clientId };
  if (jobId) filter._id = jobId;
  const jobs = await SystemJob.find(filter).lean();
  const charged = jobs.reduce((s, j) => s + Number(j.quotedAmount || 0), 0);

  const jobIds = jobs.map((j) => j._id);
  const payments = await SystemPayment.find({
    jobId: { $in: jobIds },
    status: "CONFIRMED",
  }).lean();
  const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const remaining = Math.max(0, charged - paid);
  const appreciation = appreciationFor({ charged, paid });

  return { charged, paid, remaining, appreciation, jobCount: jobs.length };
}

module.exports = {
  nextQuotationNumber,
  nextSystemInvoiceNumber,
  nextSystemReceiptNumber,
  nextRentalReceiptNumber,
  createQuotationForJob,
  createInvoiceForJob,
  createReceiptForSystemPayment,
  createRentalReceiptForPayment,
  getSystemsBalance,
  systemFolderPath,
};
