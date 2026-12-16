// Payment invoice as a real PDF (pdfkit): company logo, customer block,
// booking period, payment details, amount paid, balance after payment and the
// owner's signature image. Used by the payments route the moment money is
// recorded. Always a single A4 page — every element is placed at an explicit
// y inside the margins (nothing is ever written below maxY, which is what
// used to spill footers onto extra pages).
//
//   const buffer = await generateInvoicePdfBuffer({ invoiceNumber, ... })
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
const { toBusinessDate, diffBusinessDays } = require("../../utils/dates");
const {
  getPaymentMethodsLabel,
  getPaymentNote,
} = require("../shareTexts");

const NAVY = "#0F172A";
const BLUE = "#005098";
const SLATE = "#475569";
const MUTED = "#94A3B8";
const LINE = "#E2E8F0";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

// The company logo ships with the backend (primary — works offline) and a
// hosted copy on the deployed portal is only a fallback, plus the hand-written
// signature kept in the backend images folder. Settings.branding URLs (uploaded
// from the portal) take priority whenever they are set.
const LOGO_LOCAL_PATH = path.join(
  __dirname,
  "../../images/TranptechChairsLogo.png",
);
const LOGO_URL =
  "https://tranptechrentalsys-5qzp-tawny.vercel.app/images/TranptechChairsLogo.png";
const LOGO_ASPECT = 505 / 94; // fallback width / height when size is unknown
const SIGNATURE_PATH = path.join(__dirname, "../../images/signature.png");

const LOGO_TTL_MS = 24 * 60 * 60 * 1000;
let logoCache = { buffer: null, at: 0 };
// Per-URL cache for branding logos uploaded through Settings (Cloudinary).
const urlCache = new Map();
let signatureCache;

/**
 * Width/height of a PNG straight from its IHDR chunk (no image library
 * needed) so the header can scale the logo whatever its aspect ratio is.
 *
 * @param {Buffer} buffer
 * @returns {{width: number, height: number}|null}
 */
function logoSize(buffer) {
  try {
    if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
    if (buffer.readUInt32BE(0) !== 0x89504e47) return null; // PNG signature
    if (buffer.toString("ascii", 12, 16) !== "IHDR") return null;
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  } catch {
    return null;
  }
}

/**
 * Real pixel size of a PNG or JPEG buffer (Settings can upload either for
 * the signature). Used to lay the signature block out without guessing.
 *
 * @param {Buffer} buffer
 * @returns {{width: number, height: number}|null}
 */
function imageSize(buffer) {
  const png = logoSize(buffer);
  if (png) return png;
  try {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
    if (buffer.readUInt16BE(0) !== 0xffd8) return null; // JPEG SOI
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buffer[i + 1];
      // SOF0–SOF15 carry the frame size; DHT/JPG/DAC don't.
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          height: buffer.readUInt16BE(i + 5),
          width: buffer.readUInt16BE(i + 7),
        };
      }
      // Standalone markers (SOI/EOI/RST/…) have no length field.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        i += 2;
        continue;
      }
      i += 2 + buffer.readUInt16BE(i + 2);
    }
  } catch {
    /* fall through */
  }
  return null;
}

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

// Fetches an image URL with a per-URL TTL cache (branding uploaded from
// Settings lives on Cloudinary and is reused across renders).
async function fetchImage(url) {
  const cached = urlCache.get(url);
  if (cached && Date.now() - cached.at < LOGO_TTL_MS) return cached.buffer;
  if (process.env.NODE_ENV === "test") return null; // offline tests
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    urlCache.set(url, { buffer, at: Date.now() });
    return buffer;
  } catch {
    return cached ? cached.buffer : null;
  }
}

// Logo loading is best-effort: an offline render still produces a complete
// invoice, just without the picture. A Settings-provided URL wins; otherwise
// the local file is tried first (cached for the process) and the hosted copy
// is only a fallback.
async function loadLogo(url) {
  if (url) {
    const fromUrl = await fetchImage(url);
    if (fromUrl) return fromUrl;
  }
  const now = Date.now();
  if (logoCache.buffer && now - logoCache.at < LOGO_TTL_MS) {
    return logoCache.buffer;
  }
  try {
    const buffer = fs.readFileSync(LOGO_LOCAL_PATH);
    logoCache = { buffer, at: now };
    return buffer;
  } catch {
    /* no local copy — try the hosted one below */
  }
  // Tests run offline: render without the logo instead of waiting on a
  // network fetch that a sandbox can never complete.
  if (process.env.NODE_ENV === "test") return null;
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

// Signature: Settings URL first, bundled file as fallback.
async function loadSignature(url) {
  if (url) {
    const fromUrl = await fetchImage(url);
    if (fromUrl) return fromUrl;
  }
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
  doc
    .font(FONT_BOLD)
    .fontSize(9.5)
    .fillColor(NAVY)
    .text(String(value), x, y + 11, {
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
 * @param {object|null} p.booking   lean booking doc (code, startDate, endDate, qty, rate…)
 * @param {number} p.balance        customer balance AFTER this payment (charged - paid)
 * @param {string} [p.businessName]
 * @param {object} [p.paymentMethods] Settings.paymentMethods (numbers, banks)
 * @param {string} [p.paymentNote]     Settings.paymentNote (pickup-payment sentence)
 * @param {string} [p.logoUrl]         Settings.branding.rentalsLogoUrl
 * @param {string} [p.signatureUrl]    Settings.branding.signatureUrl
 * @param {string} [p.address]         Settings.contact.address
 * @returns {Promise<Buffer>}
 */
async function generateInvoicePdfBuffer({
  invoiceNumber,
  payment,
  customer,
  booking = null,
  balance = 0,
  businessName = "TranpTech Chair Rentals",
  paymentMethods = undefined,
  paymentNote = undefined,
  logoUrl = "",
  signatureUrl = "",
  address = "Machinjiri, Blantyre · Malawi",
}) {
  const [logo, signature] = await Promise.all([
    loadLogo(logoUrl),
    loadSignature(signatureUrl),
  ]);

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
      // Never auto-paginate: the layout is fixed and fits one A4 page.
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

    const balanceBefore = Number(balance || 0) + Number(payment.amount || 0);

    const y0 = 48;
    const logoHeight = 54;
    const invBlockWidth = 150;
    let nameX = left;
    if (logo) {
      const size = logoSize(logo);
      const logoWidth = logoHeight * (size ? size.width / size.height : LOGO_ASPECT);
      try {
        doc.image(logo, left, y0, { height: logoHeight });
        nameX = left + logoWidth + 12;
      } catch {
        nameX = left;
      }
    }
    const nameWidth = Math.max(120, right - invBlockWidth - nameX);
    doc
      .font(FONT_BOLD)
      .fontSize(14)
      .fillColor(NAVY)
      .text(businessName, nameX, y0 + 10, { width: nameWidth, lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text(address || "Machinjiri, Blantyre · Malawi", nameX, y0 + 30, {
        width: nameWidth,
        lineBreak: false,
      });

    const invX = right - invBlockWidth;
    doc
      .font(FONT_BOLD)
      .fontSize(24)
      .fillColor(BLUE)
      .text("INVOICE", invX, y0 - 4, {
        width: invBlockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(11)
      .fillColor(NAVY)
      .text(invoiceNumber, invX, y0 + 26, {
        width: invBlockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text(`Date: ${payment.paidDate}`, invX, y0 + 40, {
        width: invBlockWidth,
        align: "right",
        lineBreak: false,
      });

    // ---- Bill to ---------------------------------------------------------
    let y = 104;
    rule(doc, y);
    y += 12;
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
      customer.email || "",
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

    // ---- Booking & rental -------------------------------------------------
    y += 24;
    rule(doc, y);
    y += 12;
    doc
      .font(FONT_BOLD)
      .fontSize(8)
      .fillColor(MUTED)
      .text("BOOKING & RENTAL", left, y, { lineBreak: false });
    y += 14;

    if (booking) {
      const days =
        booking.startDate && booking.endDate
          ? `${diffBusinessDays(booking.startDate, booking.endDate) + 1} days`
          : "–";
      const period =
        booking.startDate && booking.endDate
          ? `${booking.startDate} – ${booking.endDate}`
          : "–";
      const rate = booking.flatPricePerDay
        ? `MK ${Number(booking.flatPricePerDay).toLocaleString("en-US")}/day flat (agreed)`
        : `MK ${Number(booking.ratePerChairPerDay || 0).toLocaleString("en-US")}/chair/day`;

      labelValue(doc, left, y, "BOOKING", booking.code || "–", half);
      labelValue(doc, col2, y, "RENTAL PERIOD", period, half);
      y += 34;
      labelValue(doc, left, y, "DAYS", days, half);
      labelValue(
        doc,
        col2,
        y,
        "CHAIRS",
        booking.qty != null ? `${booking.qty} chairs` : "–",
        half,
      );
      y += 34;
      labelValue(doc, left, y, "RATE", rate, half);
      labelValue(
        doc,
        col2,
        y,
        "VENUE",
        booking.venue || booking.status || "–",
        half,
      );
      y += 34;
      labelValue(doc, left, y, "BOOKING STATUS", booking.status || "–", half);
      const extra = [
        booking.pickupDate ? `Pickup ${booking.pickupDate}` : "",
        booking.returnedDate ? `Returned ${booking.returnedDate}` : "",
      ]
        .filter(Boolean)
        .join("  ·  ");
      labelValue(doc, col2, y, "PICKUP / RETURNED", extra || "–", half);
      y += 34;
    } else {
      doc
        .font(FONT)
        .fontSize(9.5)
        .fillColor(MUTED)
        .text("No booking linked to this payment", left, y, {
          width,
          lineBreak: false,
        });
      y += 30;
    }

    // ---- Payment details -------------------------------------------------
    rule(doc, y);
    y += 12;
    doc
      .font(FONT_BOLD)
      .fontSize(8)
      .fillColor(MUTED)
      .text("PAYMENT DETAILS", left, y, {
        lineBreak: false,
      });
    y += 14;
    labelValue(doc, left, y, "INVOICE NUMBER", invoiceNumber, half);
    labelValue(doc, col2, y, "PAYMENT DATE", payment.paidDate, half);
    y += 34;
    labelValue(doc, left, y, "METHOD", methodLabel(payment.method), half);
    labelValue(doc, col2, y, "REFERENCE", payment.reference || "–", half);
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

    // ---- Amounts ---------------------------------------------------------
    y += 10;
    rule(doc, y);
    y += 14;
    doc
      .font(FONT_BOLD)
      .fontSize(10)
      .fillColor(SLATE)
      .text("AMOUNT PAID", left, y, {
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(24)
      .fillColor(BLUE)
      .text(mk(payment.amount), left, y - 6, {
        width,
        align: "right",
        lineBreak: false,
      });
    y += 34;
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text("Balance before payment", left, y, {
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(9.5)
      .fillColor(NAVY)
      .text(mk(balanceBefore), left, y, {
        width,
        align: "right",
        lineBreak: false,
      });
    y += 18;
    doc
      .font(FONT)
      .fontSize(9.5)
      .fillColor(SLATE)
      .text("Balance after payment", left, y, {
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
    y += 26;
    rule(doc, y);
    y += 12;
    const methodsLabel = `Payment methods: ${getPaymentMethodsLabel(paymentMethods)}   ·   whole Kwacha`;
    doc
      .font(FONT)
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(methodsLabel, left, y, {
        // One line only: height + ellipsis truncates instead of wrapping
        // into the signature block below.
        width,
        height: 11,
        ellipsis: true,
        lineBreak: false,
      });
    // Full pickup-payment note on its own line while money is outstanding
    // (cleared in Settings → Payments to hide it).
    const pickupNote = balance > 0 ? getPaymentNote(paymentNote) : "";
    if (pickupNote) {
      doc
        .font(FONT)
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(pickupNote, left, y + 13, {
          width,
          height: 11,
          ellipsis: true,
          lineBreak: false,
        });
    }

    // ---- Signature -------------------------------------------------------
    // Anchored well inside the bottom margin so it can never push a page.
    // The box comes from the image's real dimensions, so the caption is
    // always drawn below the signature — never underneath it.
    y = 660;
    rule(doc, y);
    y += 22;
    const sigMaxW = 150;
    const sigMaxH = 64;
    const sigNat = signature ? imageSize(signature) : null;
    const sigScale = sigNat
      ? Math.min(sigMaxW / sigNat.width, sigMaxH / sigNat.height)
      : 1;
    const sigW = sigNat ? sigNat.width * sigScale : sigMaxW;
    const sigH = sigNat ? sigNat.height * sigScale : 40;
    if (signature) {
      try {
        doc.image(signature, right - sigW, y, { width: sigW });
      } catch {
        // signature file unreadable — the caption below still signs the page
      }
    }
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(MUTED)
      .text("Authorised signature", right - sigW, y + sigH + 4, {
        width: sigW,
        align: "center",
        lineBreak: false,
      });
    doc
      .font(FONT_BOLD)
      .fontSize(9.5)
      .fillColor(NAVY)
      .text(businessName, left, y + 4, {
        width: right - sigMaxW - 16,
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
        y + 18,
        { width: right - sigMaxW - 16, lineBreak: false, ellipsis: true },
      );

    // ---- Footer ----------------------------------------------------------
    // Inside the bottom margin (maxY = height - 48 ≈ 793).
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
        { width, align: "left", lineBreak: false },
      );
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(invoiceNumber, left, footerY + 8, {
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
  // exported for tests and for the amount-due statement (shared layout)
  loadLogo,
  loadSignature,
  logoSize,
  rule,
  labelValue,
  mk,
};
