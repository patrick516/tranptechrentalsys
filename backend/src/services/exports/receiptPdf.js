// Rental payment receipt as a real PDF (pdfkit): proof that money was
// received for a chair-rental customer. Cleaner and shorter than the full
// invoice — amount, method, balance and an appreciation line. Generated
// alongside the invoice every time a payment is recorded.
//
//   const buffer = await generateRentalReceiptPdf({ ... })
const PDFDocument = require("pdfkit");
const { toBusinessDate } = require("../../utils/dates");
const { formatKwacha: mk } = require("../../utils/money");
const { loadLogo, loadSignature, logoSize, rule, labelValue } = require("./invoicePdf");
const { appreciationFor } = require("../systems/appreciation");

const NAVY = "#0F172A";
const BLUE = "#005098";
const GREEN = "#289030";
const SLATE = "#475569";
const MUTED = "#94A3B8";
const LINE = "#E2E8F0";
const AMBER = "#B45309";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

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

/**
 * @param {object} p
 * @param {string} p.receiptNo   RCT-0001
 * @param {object} p.payment     lean Payment doc
 * @param {object} p.customer    lean Customer doc
 * @param {object|null} [p.booking]
 * @param {number} p.balance     customer balance AFTER this payment
 * @param {object} [p.settings]  lean Settings doc
 * @returns {Promise<Buffer>}
 */
async function generateRentalReceiptPdf({
  receiptNo,
  payment,
  customer,
  booking = null,
  balance = 0,
  settings = {},
}) {
  const businessName = settings.businessName || "TranpTech Chair Rentals";
  const [logo, signature] = await Promise.all([
    loadLogo(settings.branding?.rentalsLogoUrl || ""),
    loadSignature(settings.branding?.signatureUrl || ""),
  ]);

  const charged = Number(balance || 0) + Number(payment.amount || 0);
  const appreciation = appreciationFor({ charged, paid: charged - Number(balance || 0) });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        Title: `Receipt ${receiptNo}`,
        Author: businessName,
        Subject: `Payment receipt for ${customer?.name || "customer"}`,
        Creator: businessName,
      },
      autoFirstPage: true,
      bufferPages: false,
    });

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const width = right - left;
    const half = Math.floor(width / 2) - 8;
    const col2 = left + width / 2 + 8;

    const primaryContact =
      (customer?.contacts || []).find((c) => c.isPrimary) ||
      (customer?.contacts || [])[0] ||
      null;

    // ---- Header ----------------------------------------------------------
    const y0 = 48;
    const logoHeight = 48;
    const blockWidth = 160;
    let nameX = left;
    if (logo) {
      const size = logoSize(logo);
      const logoWidth = logoHeight * (size ? size.width / size.height : 5.4);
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
      .text(businessName, nameX, y0 + 4, { width: nameWidth, lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text(
        settings.contact?.address || "Machinjiri, Blantyre · Malawi",
        nameX,
        y0 + 24,
        { width: nameWidth, lineBreak: false, ellipsis: true },
      );
    if (settings.contact?.phone) {
      doc
        .font(FONT)
        .fontSize(9)
        .fillColor(MUTED)
        .text(settings.contact.phone, nameX, y0 + 38, {
          width: nameWidth,
          lineBreak: false,
          ellipsis: true,
        });
    }

    const titleX = right - blockWidth;
    doc
      .font(FONT_BOLD)
      .fontSize(24)
      .fillColor(GREEN)
      .text("RECEIPT", titleX, y0 - 2, {
        width: blockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(11)
      .fillColor(NAVY)
      .text(receiptNo, titleX, y0 + 28, {
        width: blockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text(`Date: ${payment.paidDate}`, titleX, y0 + 42, {
        width: blockWidth,
        align: "right",
        lineBreak: false,
      });

    // ---- Received from ---------------------------------------------------
    let y = 112;
    rule(doc, y);
    y += 12;
    doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text("RECEIVED FROM", left, y, {
      lineBreak: false,
    });
    y += 13;
    doc
      .font(FONT_BOLD)
      .fontSize(12)
      .fillColor(NAVY)
      .text(
        `${customer?.code || ""} · ${customer?.name || ""}`.replace(/^ · /, ""),
        left,
        y,
        { width, lineBreak: false, ellipsis: true },
      );
    y += 17;
    const contactLine = [
      customer?.area,
      payment.payerName || primaryContact?.name || "",
      payment.payerPhone || primaryContact?.phone || "",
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

    // ---- Payment ---------------------------------------------------------
    y += 26;
    rule(doc, y);
    y += 12;
    doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text("PAYMENT", left, y, {
      lineBreak: false,
    });
    y += 16;
    labelValue(doc, left, y, "AMOUNT RECEIVED", mk(payment.amount), half);
    labelValue(doc, col2, y, "PAYMENT DATE", payment.paidDate, half);
    y += 34;
    labelValue(doc, left, y, "METHOD", methodLabel(payment.method), half);
    labelValue(doc, col2, y, "REFERENCE", payment.reference || "–", half);
    y += 34;
    if (booking) {
      labelValue(doc, left, y, "BOOKING", booking.code || "–", half);
      labelValue(
        doc,
        col2,
        y,
        "PERIOD",
        booking.startDate && booking.endDate
          ? `${booking.startDate} – ${booking.endDate}`
          : "–",
        half,
      );
      y += 34;
    }

    // ---- Amounts ---------------------------------------------------------
    y += 8;
    rule(doc, y);
    y += 14;
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text("Balance after payment", left, y, { lineBreak: false });
    doc
      .font(FONT_BOLD)
      .fontSize(14)
      .fillColor(balance > 0 ? AMBER : GREEN)
      .text(
        balance > 0 ? `${mk(balance)} outstanding` : `${mk(0)} — fully settled`,
        left,
        y - 4,
        { width, align: "right", lineBreak: false },
      );
    y += 32;

    // ---- Appreciation ----------------------------------------------------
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

    // ---- Signature -------------------------------------------------------
    y = Math.max(y + 10, 650);
    rule(doc, y);
    y += 20;
    const sigWidth = 150;
    if (signature) {
      try {
        doc.image(signature, right - sigWidth, y - 10, { width: sigWidth });
      } catch {
        /* signature unreadable — caption still signs */
      }
    }
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text("Received with thanks", right - sigWidth, y + 20, {
        width: sigWidth,
        align: "center",
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(9.5)
      .fillColor(NAVY)
      .text(businessName, left, y + 4, {
        width: right - sigWidth - 16,
        lineBreak: false,
        ellipsis: true,
      });

    // ---- Footer ----------------------------------------------------------
    const footerY = doc.page.height - 70;
    rule(doc, footerY);
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        `Generated ${toBusinessDate()} · Africa/Blantyre`,
        left,
        footerY + 8,
        { width, lineBreak: false },
      );
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(receiptNo, left, footerY + 8, {
        width,
        align: "right",
        lineBreak: false,
      });

    doc.end();
  });
}

module.exports = { generateRentalReceiptPdf };
