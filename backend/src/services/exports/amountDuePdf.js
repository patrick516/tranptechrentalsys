// Amount-due statement as a single A4 PDF (pdfkit): the whole figure the
// customer is supposed to pay as of today, with the charge/payment breakdown
// and any open bookings. Same visual language as the invoice. When the staff
// includes manual broken chairs the document gains a BROKEN CHAIRS section
// and the headline figure becomes TOTAL DUE (amount due + broken chairs, or
// just the amount due when the client replaces the chairs himself).
//
//   const buffer = await generateAmountDuePdfBuffer(summaryFromGetAmountDue)
const PDFDocument = require("pdfkit");
const { loadLogo, rule, mk } = require("./invoicePdf");
const { toBusinessDate, diffBusinessDays } = require("../../utils/dates");
const {
  BUSINESS_DEFAULT,
  getPaymentMethodsLabel,
  getPaymentDetailLines,
  getPaymentNote,
} = require("../shareTexts");

const NAVY = "#0F172A";
const BLUE = "#005098";
const SLATE = "#475569";
const MUTED = "#94A3B8";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

const LOGO_ASPECT = 505 / 94;

const STATUS_LABELS = {
  RESERVED: "Reserved",
  OUT: "Chairs out",
  RETURNED: "Returned",
  CANCELLED: "Cancelled",
};

function signed(value) {
  const n = Number(value || 0);
  if (n === 0) return "–";
  // ASCII hyphen: the WinAnsi fonts cannot draw U+2212.
  return n < 0 ? `- ${mk(Math.abs(n))}` : mk(n);
}

/**
 * "Settle by …" block: method label, one detail line per enabled method /
 * bank (numbers and account names from Settings), then the editable
 * pickup-payment note (hidden when settings cleared it). Renders nothing
 * beyond the fixed footer so a long bank list can never collide with it.
 *
 * @returns {number} the y after the block
 */
function drawSettleBlock(doc, { left, width, y, footerY, outstanding, paymentMethods, paymentNote }) {
  if (!outstanding) {
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text("Nothing outstanding — this customer is fully settled.", left, y, {
        width,
        lineBreak: false,
        ellipsis: true,
      });
    return y + 16;
  }
  const label = getPaymentMethodsLabel(paymentMethods);
  const note = getPaymentNote(paymentNote);
  const lines = [
    { text: `Settle by ${label}`, font: FONT, size: 9, color: SLATE },
    ...getPaymentDetailLines(paymentMethods).map((text) => ({
      text,
      font: FONT,
      size: 8.5,
      color: MUTED,
    })),
    ...(note ? [{ text: note, font: FONT, size: 9, color: SLATE }] : []),
  ];
  for (const line of lines) {
    doc.font(line.font).fontSize(line.size);
    const lh = doc.currentLineHeight(true);
    // Stop before the fixed footer rule (page.height - 70), keeping two
    // line-heights of headroom so a wrapped label can never touch it.
    if (y + lh * 2 > footerY - 6) break;
    doc
      .fillColor(line.color)
      .text(line.text, left, y, { width, lineBreak: false, ellipsis: true });
    // doc.y advances per rendered line — a label that wraps to two lines
    // pushes the next detail line down with it instead of overlapping.
    y = doc.y + 4;
  }
  return y;
}

/**
 * @param {object} s  the object returned by services/amountDue.getAmountDue()
 * @returns {Promise<Buffer>}
 */
async function generateAmountDuePdfBuffer(s) {
  const logo = await loadLogo();
  const customer = s.customer || {};
  const businessName = s.businessName || BUSINESS_DEFAULT;
  const asOf = s.asOf || toBusinessDate();
  const broken = s.broken || null;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        // ASCII only: a non-ASCII char here would make pdfkit encode the
        // whole string as UTF-16 (unfriendly to grep-style assertions).
        Title: `${broken ? "Total" : "Amount"} due ${asOf} - ${customer.code || ""}`,
        Author: businessName,
        Subject: `${
          broken ? "Total" : "Amount"
        } due for ${customer.name || "customer"} as of ${asOf}`,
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

    // ---- Header ----------------------------------------------------------
    const y0 = 48;
    const logoHeight = 30;
    const titleBlockWidth = 150;
    let nameX = left;
    if (logo) {
      const logoWidth = logoHeight * LOGO_ASPECT;
      try {
        doc.image(logo, left, y0 + 2, { height: logoHeight });
        nameX = left + logoWidth + 12;
      } catch {
        nameX = left;
      }
    }
    const nameWidth = Math.max(120, right - titleBlockWidth - nameX);
    doc
      .font(FONT_BOLD)
      .fontSize(14)
      .fillColor(NAVY)
      .text(businessName, nameX, y0, { width: nameWidth, lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text("Machinjiri, Blantyre · Malawi", nameX, y0 + 20, {
        width: nameWidth,
        lineBreak: false,
      });

    const titleX = right - titleBlockWidth;
    doc
      .font(FONT_BOLD)
      .fontSize(22)
      .fillColor(BLUE)
      .text("AMOUNT DUE", titleX, y0 - 4, {
        width: titleBlockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT)
      .fontSize(10)
      .fillColor(NAVY)
      .text(`as of ${asOf}`, titleX, y0 + 24, {
        width: titleBlockWidth,
        align: "right",
        lineBreak: false,
      });
    doc
      .font(FONT)
      .fontSize(8)
      .fillColor(MUTED)
      .text("Statement of account", titleX, y0 + 38, {
        width: titleBlockWidth,
        align: "right",
        lineBreak: false,
      });

    // ---- Customer --------------------------------------------------------
    let y = 104;
    rule(doc, y);
    y += 12;
    doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text("CUSTOMER", left, y, {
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
    const contactLine = [customer.area, s.phone, customer.email]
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

    // ---- Open bookings ---------------------------------------------------
    y += 24;
    rule(doc, y);
    y += 12;
    doc
      .font(FONT_BOLD)
      .fontSize(8)
      .fillColor(MUTED)
      .text("OPEN BOOKINGS", left, y, { lineBreak: false });
    y += 14;
    const open = s.openBookings || [];
    if (open.length === 0) {
      doc
        .font(FONT)
        .fontSize(9.5)
        .fillColor(MUTED)
        .text(
          "No open bookings — no chairs currently reserved or out.",
          left,
          y,
          {
            width,
            lineBreak: false,
          },
        );
      y += 26;
    } else {
      for (const b of open.slice(0, 6)) {
        const days =
          b.startDate && b.endDate
            ? `${diffBusinessDays(b.startDate, b.endDate) + 1} days`
            : "";
        const line = [
          b.code,
          b.startDate && b.endDate ? `${b.startDate} – ${b.endDate}` : "",
          days,
          b.qty != null ? `${b.qty} chairs` : "",
          b.venue,
          STATUS_LABELS[b.status] || b.status,
        ]
          .filter(Boolean)
          .join("  ·  ");
        doc
          .font(FONT_BOLD)
          .fontSize(9.5)
          .fillColor(NAVY)
          .text(line, left, y, { width, lineBreak: false, ellipsis: true });
        y += 16;
      }
      if (open.length > 6) y += 6;
    }

    // ---- Breakdown -------------------------------------------------------
    y += 8;
    rule(doc, y);
    y += 12;
    doc
      .font(FONT_BOLD)
      .fontSize(8)
      .fillColor(MUTED)
      .text("BREAKDOWN", left, y, { lineBreak: false });
    y += 16;

    const rows = [
      ["Charges to date", mk(s.charges)],
      ["Adjustments & waivers", signed(s.credits)],
      ["Payments received", mk(s.payments)],
    ];
    for (const [label, value] of rows) {
      doc.font(FONT).fontSize(10).fillColor(SLATE).text(label, left, y, {
        lineBreak: false,
      });
      doc
        .font(FONT_BOLD)
        .fontSize(10)
        .fillColor(NAVY)
        .text(value, left, y, { width, align: "right", lineBreak: false });
      y += 20;
    }

    // ---- Broken chairs (only when the staff included them) ---------------
    if (broken) {
      y += 6;
      rule(doc, y);
      y += 12;
      doc
        .font(FONT_BOLD)
        .fontSize(8)
        .fillColor(MUTED)
        .text("BROKEN CHAIRS", left, y, { lineBreak: false });
      y += 16;
      const paying = broken.settlement === "PAYS";
      const bLabel = `${broken.qty} broken chair${
        broken.qty === 1 ? "" : "s"
      } × ${mk(broken.pricePerChair)}`;
      const bValue = paying ? mk(broken.amount) : "–";
      doc.font(FONT).fontSize(10).fillColor(SLATE).text(bLabel, left, y, {
        lineBreak: false,
      });
      doc
        .font(FONT_BOLD)
        .fontSize(10)
        .fillColor(paying ? NAVY : MUTED)
        .text(bValue, left, y, { width, align: "right", lineBreak: false });
      y += 16;
      doc
        .font(FONT)
        .fontSize(9)
        .fillColor(paying ? SLATE : MUTED)
        .text(
          paying
            ? "Added to the total — the client pays for the broken chairs."
            : "The client replaces the chairs himself — not charged.",
          left,
          y,
          { width, lineBreak: false, ellipsis: true },
        );
      y += 16;
    }

    // ---- Amount due / total ---------------------------------------------
    y += 6;
    rule(doc, y);
    y += 16;

    const payingBroken = Boolean(broken) && broken.settlement === "PAYS";

    if (payingBroken) {
      // Two figures: hire only, and hire + broken chairs.
      const chairsLabel = `${broken.qty} broken chair${broken.qty === 1 ? "" : "s"}`;

      doc
        .font(FONT_BOLD)
        .fontSize(11)
        .fillColor(SLATE)
        .text("WITHOUT BROKEN CHAIRS", left, y + 5, { lineBreak: false });
      doc
        .font(FONT_BOLD)
        .fontSize(18)
        .fillColor(NAVY)
        .text(mk(s.amountDue), left, y, {
          width,
          align: "right",
          lineBreak: false,
        });
      y += 26;
      doc
        .font(FONT)
        .fontSize(9)
        .fillColor(MUTED)
        .text("Hire charges only, broken chairs settled separately", left, y, {
          width,
          lineBreak: false,
        });
      y += 18;

      rule(doc, y);
      y += 14;

      doc
        .font(FONT_BOLD)
        .fontSize(13)
        .fillColor(NAVY)
        .text(`TOTAL WITH ${chairsLabel.toUpperCase()}`, left, y + 8, {
          lineBreak: false,
        });
      doc
        .font(FONT_BOLD)
        .fontSize(28)
        .fillColor(BLUE)
        .text(mk(s.total), left, y, {
          width,
          align: "right",
          lineBreak: false,
        });
      y += 44;
      doc
        .font(FONT)
        .fontSize(9)
        .fillColor(SLATE)
        .text(
          `Amount due ${mk(s.amountDue)} + broken chairs ${mk(broken.amount)}`,
          left,
          y,
          { width, lineBreak: false, ellipsis: true },
        );
      y += 15;
      drawSettleBlock(doc, {
        left,
        width,
        y,
        footerY: doc.page.height - 70,
        outstanding: s.total > 0,
        paymentMethods: s.paymentMethods,
        paymentNote: s.paymentNote,
      });
    } else {
      // Original single-figure layout (no broken chairs, or client replaces them).
      const headline = broken ? "TOTAL DUE" : "AMOUNT DUE";
      const headlineValue = broken ? s.total : s.amountDue;
      const dueNow = broken ? s.amountDue : null;
      doc
        .font(FONT_BOLD)
        .fontSize(13)
        .fillColor(NAVY)
        .text(headline, left, y + 8, { lineBreak: false });
      doc
        .font(FONT_BOLD)
        .fontSize(28)
        .fillColor(BLUE)
        .text(mk(headlineValue), left, y, {
          width,
          align: "right",
          lineBreak: false,
        });
      y += 44;
      if (broken) {
        doc
          .font(FONT)
          .fontSize(9)
          .fillColor(SLATE)
          .text(
            `Amount due ${mk(dueNow)} · broken chairs not charged`,
            left,
            y,
            { width, lineBreak: false, ellipsis: true },
          );
        y += 15;
      }
      drawSettleBlock(doc, {
        left,
        width,
        y,
        footerY: doc.page.height - 70,
        outstanding: headlineValue > 0,
        paymentMethods: s.paymentMethods,
        paymentNote: s.paymentNote,
      });
    }
    // ---- Footer ----------------------------------------------------------
    const footerY = doc.page.height - 70;
    rule(doc, footerY);
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        `Generated ${toBusinessDate()} · whole Kwacha · Africa/Blantyre`,
        left,
        footerY + 8,
        { width, align: "left", lineBreak: false },
      );
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        broken ? `Total due as of ${asOf}` : `Amount due as of ${asOf}`,
        left,
        footerY + 8,
        {
          width,
          align: "right",
          lineBreak: false,
        },
      );

    doc.end();
  });
}

module.exports = { generateAmountDuePdfBuffer };
