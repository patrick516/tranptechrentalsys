// Invoice lifecycle: assign the next INV-#### number, render the PDF, file it
// under the customer's invoices folder and hand back the document reference.
// Called by the payments route the moment a payment is recorded.
const Settings = require("../models/Settings");
const Payment = require("../models/Payment");
const LedgerEntry = require("../models/LedgerEntry");
const { generateInvoicePdfBuffer } = require("./exports/invoicePdf");
const { uploadBuffer } = require("./files/storage");
const { createDocumentRecord } = require("./files/documents");
const { customerFolderPath } = require("./files/folders");
const { calcBalance } = require("./ledger.calc");
const logger = require("../lib/logger");

// Atomic $inc so two payments recorded at the same instant never share a
// number. Falls back to a time-based suffix if settings are missing.
async function nextInvoiceNumber() {
  try {
    const settings = await Settings.findOneAndUpdate(
      { key: "default" },
      { $inc: { invoiceSeq: 1 } },
      { new: true, upsert: false },
    ).lean();
    const seq = Number(settings?.invoiceSeq);
    if (Number.isFinite(seq) && seq > 0) {
      return `INV-${String(seq).padStart(4, "0")}`;
    }
  } catch (err) {
    logger.warn("Invoice sequence failed, using timestamp fallback", {
      message: err.message,
    });
  }
  return `INV-${Date.now().toString().slice(-6)}`;
}

function invoiceTitle(invoiceNumber, payment, customer) {
  const amount = `MK ${Number(payment.amount || 0).toLocaleString("en-US")}`;
  // Title doubles as the download file name — keep invoice id + customer.
  const who = customer?.name ? ` · ${customer.name}` : "";
  return `${invoiceNumber}${who} · ${amount} · ${payment.paidDate}`;
}

/**
 * Generates and files the invoice for a just-recorded payment.
 * @returns {Promise<{id: string, number: string, folder: string, title: string}>}
 */
async function createInvoiceForPayment({ payment, customer, booking = null, userId = null }) {
  const settings = (await Settings.findOne({ key: "default" }).lean()) || {};
  const invoiceNumber = await nextInvoiceNumber();

  // Balance AFTER this payment (the payment row is already persisted when we
  // are called), so the invoice can show what is still outstanding.
  const [entries, payments] = await Promise.all([
    LedgerEntry.find({ customerId: customer._id }).lean(),
    Payment.find({ customerId: customer._id }).lean(),
  ]);
  const balance = calcBalance(entries, payments);

  const buffer = await generateInvoicePdfBuffer({
    invoiceNumber,
    payment,
    customer,
    booking,
    balance,
    businessName: settings.businessName || "TranpTech Chair Rentals",
    paymentMethods: settings.paymentMethods,
    paymentNote: settings.paymentNote,
    logoUrl: settings.branding?.rentalsLogoUrl || "",
    signatureUrl: settings.branding?.signatureUrl || "",
    address: settings.contact?.address || undefined,
  });

  const folder = customerFolderPath({
    customer,
    kind: "INVOICE",
    date: payment.paidDate,
  });
  const stored = await uploadBuffer({
    buffer,
    folder,
    fileName: `${invoiceNumber}.pdf`,
    mimeType: "application/pdf",
  });

  const title = invoiceTitle(invoiceNumber, payment, customer);
  const doc = await createDocumentRecord(
    {
      customerId: customer._id,
      bookingId: payment.bookingId || null,
      paymentId: payment._id,
      kind: "INVOICE",
      folder,
      title,
      storageProvider: stored.storageProvider,
      publicId: stored.publicId,
      url: stored.url,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
    },
    userId,
  );

  return {
    id: String(doc._id),
    number: invoiceNumber,
    folder,
    title,
  };
}

module.exports = { createInvoiceForPayment, nextInvoiceNumber, invoiceTitle };
