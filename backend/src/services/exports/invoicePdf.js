// Payment invoice as a real PDF (pdfkit): company logo, customer block,
// payment details, amount paid, balance after payment and the owner's
// signature image. Used by the payments route the moment money is recorded.
//
//   const buffer = await generateInvoicePdfBuffer({ invoiceNumber, ... })
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
const { toBusinessDate } = require("../../utils/dates");

const NAVY = "#0F172A";
const BLUE = "#005098";
const SLATE = "#475569";
const MUTED = "#94A3B8";
const LINE = "#E2E8F0";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

// Public logo (hosted with the deployed portal) and the hand-written
// signature kept in the backend images folder.
const LOGO_URL =
  "https://tranptechrentalsys-5qzp-tawny.vercel.app/images/RentalsLogo.png";
const LOGO_ASPECT = 505 / 94; // width / height of the hosted PNG
const SIGNATURE_PATH = path.join(__dirname, "../../images/signature.png");

const LOGO_TTL_MS = 24 * 60 * 60 * 1000;
let logoCache = { buffer: null, at: 0 };
let signatureCache;

const METHOD_LABELS = {
  AIRTEL_MONEY: "Airtel Money",
  MPAMBA: "Mpamba",
  CASH: "Cash",
  BANK: "Bank transfer",
  OTHER: "Other",
};

function mk(value) {
  return `MK ${Number(value || 0).toLocaleString("en-US")}`;
}

function methodLabel(method) {
  return METHOD_LABELS[method] || method || "–";
}

// Logo download is best-effort: an offline render still produces a complete
// invoice, just without the picture. Cached for a day.
async function loadLogo() {
  // Tests run offline: render without the logo instead of waiting on a
  // network fetch that a sandbox can never complete.
  if (process.env.NODE_ENV === "test") return null;
  const now = Date.now();
  if (logoCache.buffer && now - logoCache.at < LOGO_TTL_MS) {
    return logoCache.buffer;
  }
  try {
    const res = await fetch(LOGO_URL, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`logo HTTP ${res.status}`);
    const type = res.headers.get("content-type") || "";
    if (!type.includes("png") && !type.includes("image")) {
      throw new Error(`unexpected logo type: ${type}`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    logoCache = { buffer, at: now };
    return buffer;
  } catch {
    return logoCache.buffer; // stale cache beats no logo
  }
}

function loadSignature() {
  if (signatureCache !== undefined) return signatureCache;
  try {
    signatureCache = fs.readFileSync(SIGNATURE_PATH);
  } catch {
    signatureCache = null;
  }
  return signatureCache;
}

function rule(doc, y) {
  doc
    .moveTo(doc.page.margins.left, y)
    .lineTo(doc.page.width - doc.page.margins.right, y)
    .strokeColor(LINE)
    .lineWidth(1)
    .stroke();
}

function labelValue(doc, x, y, label, value, width) {
  doc.font(FONT).fontSize(8).fillColor(MUTED).text(label, x, y, {
    width,
    lineBreak: false,
  });
  doc.font(FONT_BOLD).fontSize(9.5).fillColor(NAVY).text(String(value), x, y + 11, {
    width,
    lineBreak: false,
    ellipsis: true,
  });
}

/**
 * @param {object} p
 * @param {string} p.invoiceNumber  INV-0001
 * @param {object} p.payment        lean payment doc (amount, method, reference, paidDate, payerName, payerPhone)
 * @param {object} p.customer       lean customer doc (code, name, area, contacts)
 * @param {object|null} p.booking   lean booking doc (code) when the payment is tied to one
 * @param {number} p.balance        customer balance AFTER this payment (charged - paid)
 * @param {string} [p.businessName]
 * @returns {Promise<Buffer>}
 */
async function generateInvoicePdfBuffer({
  invoiceNumber,
  payment,
  customer,
  booking = null,
  balance = 0,
  businessName = "TranpTech Chair Rentals",
}) {
  const [logo, signature] = await Promise.all([loadLogo(), loadSignature()]);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        Title: `Invoice ${invoiceNumber}`,
        Author: businessName,
        Subject: `Payment invoice for ${customer?.name || "customer"}`,
        Creator: businessName,
      },
    });

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const width = right - left;
    const half = Math.floor(width / 2) - 8;

    const primaryContact =
      (customer?.contacts || []).find((c) => c.isPrimary) ||
      (customer?.contacts || [])[0] ||
      null;

    // ---- Header: logo + company, invoice title on the right --------------
    let y = 48;
    const logoHeight = 40;
    let nameX = left;
    if (logo) {
      const logoWidth = logoHeight * LOGO_ASPECT;
      try {
        doc.image(logo, left, y, { height: logoHeight });
        nameX = left + logoWidth + 12;
      } catch {
        nameX = left;
      }
    }
    doc
      .font(FONT_BOLD)
      .fontSize(15)
      .fillColor(NAVY)
      .text(businessName, nameX, y + 4, { width: right - nameX - 140, lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text("Chair rentals · Blantyre, Malawi", nameX, y + 24, {
        width: right - nameX - 140,
        lineBreak: false,
      });

    doc
      .font(FONT_BOLD)
      .fontSize(26)
      .fillColor(BLUE)
      .text("INVOICE", left, y - 2, { width, align: "right", lineBreak: false });
    doc
      .font(FONT_BOLD)
      .fontSize(11)
      .fillColor(NAVY)
      .text(invoiceNumber, left, y + 30, { width, align: "right", lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text(`Date: ${payment.paidDate}`, left, y + 44, {
        width,
        align: "right",
        lineBreak: false,
      });

    y = 112;
    rule(doc, y);

    // ---- Bill to ---------------------------------------------------------
    y += 14;
    doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text("BILL TO", left, y, {
      lineBreak: false,
    });
    y += 13;
    doc
      .font(FONT_BOLD)
      .fontSize(12)
      .fillColor(NAVY)
      .text(
        `${customer.code || ""} · ${customer.name || ""}`.replace(/^ · /, ""),
        left,
        y,
        { width, lineBreak: false, ellipsis: true },
      );
    y += 17;
    const contactLine = [
      customer.area,
      primaryContact ? primaryContact.name : "",
      primaryContact ? primaryContact.phone : "",
    ]
      .filter(Boolean)
      .join("  ·  ");
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text(contactLine || "No contact on file", left, y, {
        width,
        lineBreak: false,
        ellipsis: true,
      });

    // ---- Payment details -------------------------------------------------
    y += 34;
    rule(doc, y);
    y += 14;
    doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text("PAYMENT DETAILS", left, y, {
      lineBreak: false,
    });
    y += 14;

    const col2 = left + width / 2 + 8;
    labelValue(doc, left, y, "INVOICE NUMBER", invoiceNumber, half);
    labelValue(doc, col2, y, "PAYMENT DATE", payment.paidDate, half);
    y += 34;
    labelValue(doc, left, y, "METHOD", methodLabel(payment.method), half);
    labelValue(
      doc,
      col2,
      y,
      "REFERENCE",
      payment.reference || "–",
      half,
    );
    y += 34;
    labelValue(
      doc,
      left,
      y,
      "PAYER",
      payment.payerName || primaryContact?.name || customer.name,
      half,
    );
    labelValue(
      doc,
      col2,
      y,
      "PAYER PHONE",
      payment.payerPhone || primaryContact?.phone || "–",
      half,
    );
    y += 34;
    labelValue(doc, left, y, "BOOKING", booking ? booking.code : "–", half);
    labelValue(doc, col2, y, "CUSTOMER STATUS", customer.status || "ACTIVE", half);

    // ---- Amounts ---------------------------------------------------------
    y += 44;
    rule(doc, y);
    y += 16;
    doc.font(FONT_BOLD).fontSize(10).fillColor(SLATE).text("AMOUNT PAID", left, y, {
      lineBreak: false,
    });
    doc
      .font(FONT_BOLD)
      .fontSize(24)
      .fillColor(BLUE)
      .text(mk(payment.amount), left, y + 14, {
        width,
        align: "right",
        lineBreak: false,
      });
    y += 46;
    doc.font(FONT).fontSize(9.5).fillColor(SLATE).text("Balance after payment", left, y, {
      lineBreak: false,
    });
    doc
      .font(FONT_BOLD)
      .fontSize(9.5)
      .fillColor(balance > 0 ? "#B45309" : "#047857")
      .text(
        balance > 0 ? `${mk(balance)} outstanding` : `${mk(0)} — fully settled`,
        left,
        y,
        { width, align: "right", lineBreak: false },
      );

    // ---- Signature -------------------------------------------------------
    y += 40;
    rule(doc, y);
    y += 26;
    const sigWidth = 150;
    if (signature) {
      try {
        doc.image(signature, right - sigWidth, y - 8, { width: sigWidth });
      } catch {
        // signature file unreadable — the caption below still signs the page
      }
    }
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text("Authorised signature", right - sigWidth, y + 24, {
        width: sigWidth,
        align: "center",
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(9.5)
      .fillColor(NAVY)
      .text(businessName, left, y + 6, {
        width: right - sigWidth - 16,
        lineBreak: false,
        ellipsis: true,
      });
    doc
      .font(FONT)
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(
        "This invoice was generated automatically when the payment was recorded.",
        left,
        y + 20,
        { width: right - sigWidth - 16, lineBreak: false, ellipsis: true },
      );

    // ---- Footer ----------------------------------------------------------
    const footerY = doc.page.height - 36;
    rule(doc, footerY - 8);
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        `Generated ${toBusinessDate()} · whole Kwacha · Africa/Blantyre`,
        left,
        footerY,
        { width, align: "left", lineBreak: false },
      );
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(invoiceNumber, left, footerY, {
        width,
        align: "right",
        lineBreak: false,
      });

    doc.end();
  });
}

module.exports = {
  generateInvoicePdfBuffer,
  METHOD_LABELS,
  // exported for tests
  loadLogo,
  loadSignature,
};
