// TranpTech Systems documents as real PDFs (pdfkit): quotation, invoice and
// receipt. One A4 page each, explicit y placement (never spills a page).
// Branding (logo, contact, address) comes from Settings so uploads in the
// portal replace the bundled fallbacks everywhere.
//
//   const buffer = await generateSystemQuotationPdf({ ... })
const PDFDocument = require("pdfkit");
const { toBusinessDate } = require("../../utils/dates");
const { formatKwacha: mk } = require("../../utils/money");
const { loadLogo, loadSignature, logoSize, rule, labelValue } = require("./invoicePdf");

const NAVY = "#0F172A";
const BLUE = "#005098";
const GREEN = "#289030";
const SLATE = "#475569";
const MUTED = "#94A3B8";
const LINE = "#E2E8F0";
const AMBER = "#B45309";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

const SYSTEMS_NAME = "TranpTech Systems";
const SYSTEMS_FALLBACK_ADDRESS = "Machinjiri, Blantyre · Malawi";

const METHOD_LABELS = {
  AIRTEL_MONEY: "Airtel Money",
  MPAMBA: "Mpamba",
  CASH: "Cash",
  BANK: "Bank transfer",
  OTHER: "Other",
};

function methodLabel(method) {
  return METHOD_LABELS[method] || method || "–";
}

function contactLine(settings) {
  const c = settings?.contact || {};
  return [c.phone, c.email, c.website].filter(Boolean).join("  ·  ");
}

function addressLine(settings) {
  return settings?.contact?.address || SYSTEMS_FALLBACK_ADDRESS;
}

/**
 * Shared header: systems logo (Settings → branding) + company block on the
 * left, document title/number/date block on the right. Returns the y where
 * the body may start.
 */
function drawHeader(doc, { title, number, date, settings, logo }) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const y0 = 48;
  const logoHeight = 48;
  const blockWidth = 170;
  let nameX = left;

  if (logo) {
    const size = logoSize(logo);
    const logoWidth = logoHeight * (size ? size.width / size.height : 4);
    try {
      doc.image(logo, left, y0, { height: logoHeight });
      nameX = left + logoWidth + 12;
    } catch {
      nameX = left;
    }
  }

  const nameWidth = Math.max(120, right - blockWidth - nameX);
  doc
    .font(FONT_BOLD)
    .fontSize(14)
    .fillColor(NAVY)
    .text(SYSTEMS_NAME, nameX, y0 + 4, { width: nameWidth, lineBreak: false });
  doc
    .font(FONT)
    .fontSize(8.5)
    .fillColor(SLATE)
    .text(addressLine(settings), nameX, y0 + 24, {
      width: nameWidth,
      lineBreak: false,
      ellipsis: true,
    });
  const contact = contactLine(settings);
  if (contact) {
    doc
      .font(FONT)
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(contact, nameX, y0 + 38, {
        width: nameWidth,
        lineBreak: false,
        ellipsis: true,
      });
  }

  const titleX = right - blockWidth;
  doc
    .font(FONT_BOLD)
    .fontSize(22)
    .fillColor(BLUE)
    .text(title, titleX, y0 - 2, {
      width: blockWidth,
      align: "right",
      lineBreak: false,
    });
  doc
    .font(FONT_BOLD)
    .fontSize(11)
    .fillColor(NAVY)
    .text(number, titleX, y0 + 26, {
      width: blockWidth,
      align: "right",
      lineBreak: false,
    });
  doc
    .font(FONT)
    .fontSize(9)
    .fillColor(MUTED)
    .text(`Date: ${date}`, titleX, y0 + 40, {
      width: blockWidth,
      align: "right",
      lineBreak: false,
    });

  let y = 112;
  rule(doc, y);
  return y + 14;
}

function sectionTitle(doc, text, x, y) {
  doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text(text, x, y, {
    lineBreak: false,
  });
  return y + 14;
}

function footer(doc, number, settings, footerY) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  rule(doc, footerY);
  const phone = settings?.contact?.phone;
  doc
    .font(FONT)
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(
      `${phone ? `${phone}  ·  ` : ""}Generated ${toBusinessDate()} · Africa/Blantyre`,
      left,
      footerY + 8,
      { width, lineBreak: false, ellipsis: true },
    );
  doc
    .font(FONT)
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(number, left, footerY + 8, {
      width,
      align: "right",
      lineBreak: false,
    });
}

// Signature zone: rule, the signature image fitted inside a fixed box (so a
// tall scan can never sprawl over the caption), caption underneath, brand
// name on the left. Returns the y where the block ends.
function signatureBlock(doc, { y, signature, caption }) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  rule(doc, y);
  const boxW = 150;
  const boxH = 46;
  const imgTop = y + 14;
  if (signature) {
    try {
      doc.image(signature, right - boxW, imgTop, {
        fit: [boxW, boxH],
        align: "right",
        valign: "bottom",
      });
    } catch {
      /* unreadable signature — the caption still signs the page */
    }
  }
  const captionY = imgTop + boxH + 4;
  doc
    .font(FONT)
    .fontSize(9)
    .fillColor(MUTED)
    .text(caption, right - boxW, captionY, {
      width: boxW,
      align: "center",
      lineBreak: false,
    });
  doc
    .font(FONT_BOLD)
    .fontSize(9.5)
    .fillColor(NAVY)
    .text(SYSTEMS_NAME, left, captionY + 1, {
      width: right - boxW - 16,
      lineBreak: false,
      ellipsis: true,
    });
  return captionY + 16;
}

// Signature sits right after the content (never a dead gap in the middle);
// the floor only matters for unusually long documents so nothing collides
// with the bottom margin. Footer follows the signature, not the page edge.
function signatureY(doc, contentEnd, gap = 20) {
  const maxSigY = doc.page.height - 48 - 110;
  return Math.min(contentEnd + gap, maxSigY);
}

function clientBlock(doc, y, client) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  y = sectionTitle(doc, "CLIENT", left, y);
  doc
    .font(FONT_BOLD)
    .fontSize(12)
    .fillColor(NAVY)
    .text(client?.name || "–", left, y, { width, lineBreak: false, ellipsis: true });
  y += 17;
  const line = [client?.code, client?.phone, client?.location, client?.email]
    .filter(Boolean)
    .join("  ·  ");
  doc
    .font(FONT)
    .fontSize(9.5)
    .fillColor(SLATE)
    .text(line || "No contact on file", left, y, {
      width,
      lineBreak: false,
      ellipsis: true,
    });
  return y + 22;
}

function jobBlock(doc, y, job) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const half = Math.floor(width / 2) - 8;
  const col2 = left + width / 2 + 8;

  y = sectionTitle(doc, "JOB", left, y);
  doc
    .font(FONT_BOLD)
    .fontSize(12)
    .fillColor(NAVY)
    .text(job?.title || "–", left, y, { width, lineBreak: false, ellipsis: true });
  y += 18;
  labelValue(doc, left, y, "JOB NUMBER", job?.code || "–", half);
  labelValue(doc, col2, y, "STATUS", job?.status || "–", half);
  y += 32;
  if (job?.description) {
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text(job.description, left, y, {
        width,
        height: 52,
        ellipsis: true,
      });
    y += 20 + Math.min(52, doc.heightOfString(job.description, { width }));
  }
  return y + 6;
}

// pdfkit's file-ID hash calls .valueOf() on every info value, so an
// undefined Author/Title crashes the render. Callers pass either casing —
// accept both and always fall back to the brand name.
function newDoc({ title, author, Author }) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 48, bottom: 48, left: 48, right: 48 },
    info: {
      Title: title || SYSTEMS_NAME,
      Author: author || Author || SYSTEMS_NAME,
      Creator: SYSTEMS_NAME,
    },
    autoFirstPage: true,
    bufferPages: false,
  });
  return doc;
}

function collect(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

/**
 * Quotation PDF — what we charge for a job, before/independent of billing.
 * @param {object} p
 * @param {string} p.quotationNo  QT-0001
 * @param {object} p.job          lean SystemJob
 * @param {object} p.client       lean SystemClient
 * @param {object} [p.settings]   lean Settings doc
 * @returns {Promise<Buffer>}
 */
async function generateSystemQuotationPdf({ quotationNo, job, client, settings = {} }) {
  const [logo, signature] = await Promise.all([
    loadLogo(settings.branding?.systemsLogoUrl || ""),
    loadSignature(settings.branding?.signatureUrl || ""),
  ]);
  const doc = newDoc({
    title: `Quotation ${quotationNo}`,
    Author: SYSTEMS_NAME,
  });
  const done = collect(doc);

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;

  let y = drawHeader(doc, {
    title: "QUOTATION",
    number: quotationNo,
    date: toBusinessDate(),
    settings,
    logo,
  });

  y = clientBlock(doc, y, client);
  y = jobBlock(doc, y, job);

  rule(doc, y);
  y += 14;
  y = sectionTitle(doc, "QUOTED AMOUNT", left, y);
  doc
    .font(FONT)
    .fontSize(10)
    .fillColor(SLATE)
    .text("Total charge for this job", left, y, { lineBreak: false });
  doc
    .font(FONT_BOLD)
    .fontSize(26)
    .fillColor(BLUE)
    .text(mk(job.quotedAmount), left, y - 8, {
      width,
      align: "right",
      lineBreak: false,
    });
  y += 40;
  doc
    .font(FONT)
    .fontSize(9)
    .fillColor(MUTED)
    .text(
      "Quotation valid for 14 days from the date above · whole Kwacha · terms agreed on acceptance.",
      left,
      y,
      { width, lineBreak: false, ellipsis: true },
    );

  // Signature straight after the terms, footer right below it — no dead
  // gap between the last line and the signature block.
  const qSigY = signatureY(doc, y + 16);
  const qSigBottom = signatureBlock(doc, {
    y: qSigY,
    signature,
    caption: "Authorised signature",
  });
  footer(doc, quotationNo, settings, qSigBottom + 10);
  doc.end();
  return done;
}

/**
 * Invoice PDF — billed amount, payments received so far and balance due.
 * @param {object} p
 * @param {string} p.invoiceNo  INV-S-0001
 * @param {object} p.job
 * @param {object} p.client
 * @param {Array}  [p.payments] confirmed SystemPayment docs (newest first)
 * @param {number} p.balance    outstanding after payments
 * @param {object} [p.settings]
 * @returns {Promise<Buffer>}
 */
async function generateSystemInvoicePdf({
  invoiceNo,
  job,
  client,
  payments = [],
  balance = 0,
  appreciation = null,
  settings = {},
}) {
  const [logo, signature] = await Promise.all([
    loadLogo(settings.branding?.systemsLogoUrl || ""),
    loadSignature(settings.branding?.signatureUrl || ""),
  ]);
  const doc = newDoc({ title: `Invoice ${invoiceNo}`, Author: SYSTEMS_NAME });
  const done = collect(doc);

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const half = Math.floor(width / 2) - 8;
  const col2 = left + width / 2 + 8;

  const paid = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  let y = drawHeader(doc, {
    title: "INVOICE",
    number: invoiceNo,
    date: toBusinessDate(),
    settings,
    logo,
  });

  y = clientBlock(doc, y, client);
  y = jobBlock(doc, y, job);

  rule(doc, y);
  y += 14;
  y = sectionTitle(doc, "AMOUNTS", left, y);
  labelValue(doc, left, y, "CHARGED", mk(job.quotedAmount), half);
  labelValue(doc, col2, y, "PAID TO DATE", mk(paid), half);
  y += 34;
  labelValue(doc, left, y, "BALANCE DUE", mk(balance), half);
  labelValue(
    doc,
    col2,
    y,
    "PAYMENTS",
    payments.length ? `${payments.length} recorded` : "None yet",
    half,
  );
  y += 40;

  // Payment lines (latest few)
  if (payments.length) {
    rule(doc, y);
    y += 12;
    y = sectionTitle(doc, "PAYMENTS RECEIVED", left, y);
    for (const p of payments.slice(0, 5)) {
      doc
        .font(FONT)
        .fontSize(9)
        .fillColor(SLATE)
        .text(
          `${p.paidDate}  ·  ${methodLabel(p.method)}  ·  ${p.receiptNo || "–"}  ·  ${p.reference || ""}`.trim(),
          left,
          y,
          { width: width - 110, lineBreak: false, ellipsis: true },
        );
      doc
        .font(FONT_BOLD)
        .fontSize(9)
        .fillColor(NAVY)
        .text(mk(p.amount), left, y, {
          width,
          align: "right",
          lineBreak: false,
        });
      y += 16;
    }
  }

  // Balance banner
  y += 8;
  rule(doc, y);
  y += 14;
  doc
    .font(FONT_BOLD)
    .fontSize(10)
    .fillColor(SLATE)
    .text("AMOUNT DUE NOW", left, y, { lineBreak: false });
  doc
    .font(FONT_BOLD)
    .fontSize(24)
    .fillColor(balance > 0 ? AMBER : GREEN)
    .text(balance > 0 ? mk(balance) : `${mk(0)} — fully settled`, left, y - 6, {
      width,
      align: "right",
      lineBreak: false,
    });

  // Thank-you — the invoice is the one document that sums every payment
  // (receipts stay independent and thank for their own amount only).
  if (paid > 0 && appreciation) {
    const boxTop = y + 30;
    doc
      .roundedRect(left, boxTop, width, 74, 6)
      .fillColor(appreciation.tier === "SETTLED" ? "#ECFDF5" : "#EFF6FF");
    doc
      .font(FONT_BOLD)
      .fontSize(11)
      .fillColor(appreciation.tier === "SETTLED" ? "#047857" : BLUE)
      .text(appreciation.headline, left + 14, boxTop + 12, {
        width: width - 28,
        lineBreak: false,
        ellipsis: true,
      });
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text(appreciation.message, left + 14, boxTop + 32, {
        width: width - 28,
        height: 34,
        ellipsis: true,
      });
    y = boxTop + 88;
  }

  // Signature straight after the amount due, footer right below it.
  const iSigY = signatureY(doc, y + 34);
  const iSigBottom = signatureBlock(doc, {
    y: iSigY,
    signature,
    caption: "Authorised signature",
  });
  footer(doc, invoiceNo, settings, iSigBottom + 10);
  doc.end();
  return done;
}

/**
 * Receipt PDF — clean proof of one payment with balance and appreciation.
 * @param {object} p
 * @param {string} p.receiptNo    RCT-0001
 * @param {object} p.payment      lean SystemPayment
 * @param {object} p.job
 * @param {object} p.client
 * @param {number} p.balance      job balance AFTER this payment
 * @param {object} p.appreciation from services/systems/appreciation
 * @param {object} [p.settings]
 * @returns {Promise<Buffer>}
 */
async function generateSystemReceiptPdf({
  receiptNo,
  payment,
  job,
  client,
  balance = 0,
  appreciation = null,
  settings = {},
}) {
  const [logo, signature] = await Promise.all([
    loadLogo(settings.branding?.systemsLogoUrl || ""),
    loadSignature(settings.branding?.signatureUrl || ""),
  ]);
  const doc = newDoc({ title: `Receipt ${receiptNo}`, Author: SYSTEMS_NAME });
  const done = collect(doc);

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const half = Math.floor(width / 2) - 8;
  const col2 = left + width / 2 + 8;

  let y = drawHeader(doc, {
    title: "RECEIPT",
    number: receiptNo,
    date: payment.paidDate,
    settings,
    logo,
  });

  y = clientBlock(doc, y, client);

  rule(doc, y);
  y += 14;
  y = sectionTitle(doc, "PAYMENT DETAILS", left, y);
  labelValue(doc, left, y, "AMOUNT RECEIVED", mk(payment.amount), half);
  labelValue(doc, col2, y, "PAYMENT DATE", payment.paidDate, half);
  y += 34;
  labelValue(doc, left, y, "METHOD", methodLabel(payment.method), half);
  labelValue(doc, col2, y, "REFERENCE", payment.reference || "–", half);
  y += 34;
  labelValue(doc, left, y, "JOB", `${job.code} · ${job.title}`.slice(0, 60), half);
  labelValue(
    doc,
    col2,
    y,
    "RECEIVED FROM",
    payment.payerName || client?.name || "–",
    half,
  );
  y += 40;

  // Balance block
  rule(doc, y);
  y += 14;
  doc
    .font(FONT)
    .fontSize(9.5)
    .fillColor(SLATE)
    .text("Job balance after this payment", left, y, { lineBreak: false });
  doc
    .font(FONT_BOLD)
    .fontSize(14)
    .fillColor(balance > 0 ? AMBER : GREEN)
    .text(balance > 0 ? `${mk(balance)} outstanding` : `${mk(0)} — fully settled`, left, y - 4, {
      width,
      align: "right",
      lineBreak: false,
    });
  y += 30;

  // Appreciation — full thanks when settled, short thanks for majority, plain otherwise
  if (appreciation) {
    const boxTop = y;
    doc
      .roundedRect(left, boxTop, width, 74, 6)
      .fillColor(appreciation.tier === "SETTLED" ? "#ECFDF5" : "#EFF6FF");
    doc
      .font(FONT_BOLD)
      .fontSize(11)
      .fillColor(appreciation.tier === "SETTLED" ? "#047857" : BLUE)
      .text(appreciation.headline, left + 14, boxTop + 12, {
        width: width - 28,
        lineBreak: false,
        ellipsis: true,
      });
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text(appreciation.message, left + 14, boxTop + 32, {
        width: width - 28,
        height: 34,
        ellipsis: true,
      });
    y = boxTop + 88;
  }

  // Signature straight after the balance/appreciation block.
  const rSigY = signatureY(doc, y + 16);
  const rSigBottom = signatureBlock(doc, {
    y: rSigY,
    signature,
    caption: "Received with thanks",
  });
  footer(doc, receiptNo, settings, rSigBottom + 10);
  doc.end();
  return done;
}

module.exports = {
  generateSystemQuotationPdf,
  generateSystemInvoicePdf,
  generateSystemReceiptPdf,
  SYSTEMS_NAME,
  METHOD_LABELS,
};
