// Amount-due statement as a single A4 PDF (pdfkit): the whole figure the
// customer is supposed to pay as of today, with the charge/payment breakdown,
// any open bookings, the persisted DAMAGE & REPAIRS rows (broken / cracked /
// lost chairs — replacement price or repair cost, already included in the
// total) and the payments received so far. Same visual language as the
// invoice.
//
//   const buffer = await generateAmountDuePdfBuffer(summaryFromGetAmountDue)
const PDFDocument = require("pdfkit");
const { loadLogo, logoSize, rule, mk } = require("./invoicePdf");
const { toBusinessDate, diffBusinessDays } = require("../../utils/dates");
const {
  BUSINESS_DEFAULT,
  getPaymentMethodsLabel,
  getPaymentDetailLines,
  getPaymentNote,
} = require("../shareTexts");
const { damageItemLabel } = require("../damage.service");

const NAVY = "#0F172A";
const BLUE = "#005098";
const SLATE = "#475569";
const MUTED = "#94A3B8";

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

const LOGO_ASPECT = 505 / 94;

// Vertical budget guards: the totals block and the settle block always get
// their space; optional sections (damage rows, payment history) are drawn
// only while there is room left above them.
const TOTALS_NEED = 133;
const SETTLE_NEED = 140;

const STATUS_LABELS = {
  RESERVED: "Reserved",
  OUT: "Chairs out",
  RETURNED: "Returned",
  CANCELLED: "Cancelled",
};

const DAMAGE_ROW_CAP = 5;
const PAYMENT_ROW_CAP = 2;
const OPEN_BOOKING_CAP = 5;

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

/** Section heading: rule + small caps label; returns the y for content. */
function sectionHead(doc, { left, y, text, gap = 8 }) {
  rule(doc, y + gap);
  const top = y + gap + 12;
  doc.font(FONT_BOLD).fontSize(8).fillColor(MUTED).text(text, left, top, {
    lineBreak: false,
  });
  return top + 16;
}

/**
 * @param {object} s  the object returned by services/amountDue.getAmountDue()
 * @returns {Promise<Buffer>}
 */
async function generateAmountDuePdfBuffer(s) {
  const logo = await loadLogo(s.logoUrl || "");
  const logoRatio = (logo && logoSize(logo)) || null;
  const customer = s.customer || {};
  const businessName = s.businessName || BUSINESS_DEFAULT;
  const asOf = s.asOf || toBusinessDate();
  const damage = s.damage || null;
  const damageRows = damage?.rowCount || 0;
  const paymentList = s.paymentList || [];

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        // ASCII only: a non-ASCII char here would make pdfkit encode the
        // whole string as UTF-16 (unfriendly to grep-style assertions).
        Title: `${damageRows > 0 ? "Total" : "Amount"} due ${asOf} - ${customer.code || ""}`,
        Author: businessName,
        Subject: `${
          damageRows > 0 ? "Total" : "Amount"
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
    const footerY = doc.page.height - 70;
    // True while an optional section still fits above totals + settle block.
    const roomFor = (need) => y + need + TOTALS_NEED + SETTLE_NEED <= footerY;

    // ---- Header ----------------------------------------------------------
    const y0 = 48;
    const logoHeight = 54;
    const titleBlockWidth = 150;
    let nameX = left;
    if (logo) {
      const ratio = logoRatio
        ? logoRatio.width / logoRatio.height
        : LOGO_ASPECT;
      const logoWidth = logoHeight * ratio;
      try {
        doc.image(logo, left, y0, { height: logoHeight });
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
      .text(businessName, nameX, y0 + 10, { width: nameWidth, lineBreak: false });
    doc
      .font(FONT)
      .fontSize(9)
      .fillColor(SLATE)
      .text(s.address || "Machinjiri, Blantyre · Malawi", nameX, y0 + 30, {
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
    y = sectionHead(doc, { left, y: y + 24, text: "OPEN BOOKINGS" });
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
      for (const b of open.slice(0, OPEN_BOOKING_CAP)) {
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
      if (open.length > OPEN_BOOKING_CAP) y += 6;
    }

    // ---- Breakdown -------------------------------------------------------
    y = sectionHead(doc, { left, y: y + 8, text: "BREAKDOWN" });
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

    // ---- Damage & repairs (persisted assessment rows) --------------------
    if (damageRows > 0) {
      const lines = damage.lines.slice(0, DAMAGE_ROW_CAP);
      const noteNeeded = 16;
      const need = 12 + 16 + lines.length * 16 + noteNeeded;
      if (roomFor(need - noteNeeded)) {
        y = sectionHead(doc, { left, y: y + 6, text: "DAMAGE & REPAIRS" });
        for (const item of lines) {
          const paying = item.charge > 0;
          const label = damageItemLabel(item);
          const repair =
            item.settlement === "PAYS_REPAIR" ||
            (item.settlement === "PAYS" && item.kind === "CRACKED")
              ? " (repair)"
              : "";
          const where = item.bookingCode ? ` · ${item.bookingCode}` : "";
          const leftText = `${label}${repair} × ${mk(item.unitPrice)}${where}`;
          doc.font(FONT).fontSize(9.5).fillColor(SLATE).text(leftText, left, y, {
            width: width - 90,
            lineBreak: false,
            ellipsis: true,
          });
          const rightText = paying
            ? mk(item.amount)
            : item.settlement === "WAIVED"
              ? "waived"
              : "–";
          doc
            .font(FONT_BOLD)
            .fontSize(9.5)
            .fillColor(paying ? NAVY : MUTED)
            .text(rightText, left, y, {
              width,
              align: "right",
              lineBreak: false,
            });
          y += 16;
        }
        if (damage.lines.length > lines.length) {
          doc
            .font(FONT)
            .fontSize(8.5)
            .fillColor(MUTED)
            .text(
              `+ ${damage.lines.length - lines.length} more row(s) on file`,
              left,
              y,
              { lineBreak: false },
            );
          y += 14;
        }
        if (roomFor(need)) {
          const replaceQty = damage.replaceQty || 0;
          const waivedQty = damage.waivedQty || 0;
          const freeBits = [];
          if (replaceQty > 0) {
            freeBits.push(`${replaceQty} chair(s) replaced by the client`);
          }
          if (waivedQty > 0) freeBits.push(`${waivedQty} chair(s) waived by us`);
          const noteText =
            damage.charge > 0
              ? `Included in the total — ${mk(damage.charge)} for damage & repairs${
                  freeBits.length > 0
                    ? `; ${freeBits.join(", ")}, not charged`
                    : ""
                }.`
              : freeBits.length > 0
                ? `${freeBits.join(", ")} — not charged.`
                : "Not charged — see the rows above.";
          doc
            .font(FONT)
            .fontSize(8.5)
            .fillColor(SLATE)
            .text(noteText, left, y, { width, lineBreak: false, ellipsis: true });
          y += 16;
        }
      }
    }

    // ---- Payments received so far ---------------------------------------
    if (paymentList.length > 0) {
      const lines = paymentList.slice(0, PAYMENT_ROW_CAP);
      const need = 12 + 16 + lines.length * 15 + 14;
      if (roomFor(need)) {
        y = sectionHead(doc, { left, y: y + 6, text: "PAYMENTS RECEIVED" });
        for (const p of lines) {
          const leftText = [p.paidDate, p.method, p.reference]
            .filter(Boolean)
            .join("  ·  ");
          doc.font(FONT).fontSize(9.5).fillColor(SLATE).text(leftText, left, y, {
            width: width - 90,
            lineBreak: false,
            ellipsis: true,
          });
          doc
            .font(FONT_BOLD)
            .fontSize(9.5)
            .fillColor(NAVY)
            .text(mk(p.amount), left, y, {
              width,
              align: "right",
              lineBreak: false,
            });
          y += 15;
        }
        if (paymentList.length > lines.length) {
          doc
            .font(FONT)
            .fontSize(8.5)
            .fillColor(MUTED)
            .text(
              `+ ${paymentList.length - lines.length} earlier payment(s) · total received ${mk(s.payments)}`,
              left,
              y,
              { width, lineBreak: false, ellipsis: true },
            );
          y += 14;
        }
      }
    }

    // ---- Amount due / total ---------------------------------------------
    const charge = damage?.charge || 0;
    const payingDamage = charge > 0;
    const replaceQty = damage?.replaceQty || 0;
    const waivedQty = damage?.waivedQty || 0;
    const freeTotalBits = [];
    if (replaceQty > 0) {
      freeTotalBits.push(`${replaceQty} chair(s) replaced by the client — not charged`);
    }
    if (waivedQty > 0) {
      freeTotalBits.push(`${waivedQty} chair(s) waived — not charged`);
    }

    y += 6;
    rule(doc, y);
    y += 16;

    if (payingDamage) {
      // Explicit addition: what is owed without damage, plus the damage, is
      // the total — the reader can see the total includes damage & repairs.
      const hireLabel =
        (s.payments || 0) > 0
          ? "Hire & other charges (after payments)"
          : "Hire & other charges";
      const sumRows = [
        [hireLabel, mk(s.withoutDamage ?? s.amountDue), false],
        ["Damage & repairs", `+ ${mk(charge)}`, true],
      ];
      for (const [label, value, isDamage] of sumRows) {
        doc.font(FONT).fontSize(10).fillColor(SLATE).text(label, left, y, {
          lineBreak: false,
        });
        doc
          .font(FONT_BOLD)
          .fontSize(10)
          .fillColor(isDamage ? BLUE : NAVY)
          .text(value, left, y, {
            width,
            align: "right",
            lineBreak: false,
          });
        y += 18;
      }

      y += 4;
      rule(doc, y);
      y += 14;

      doc
        .font(FONT_BOLD)
        .fontSize(13)
        .fillColor(NAVY)
        .text("TOTAL DUE", left, y + 8, { lineBreak: false });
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
          `Damage & repairs are included in this total${
            (s.payments || 0) > 0
              ? ` · payments received ${mk(s.payments)} already deducted`
              : ""
          }`,
          left,
          y,
          { width, lineBreak: false, ellipsis: true },
        );
      y += 15;
      drawSettleBlock(doc, {
        left,
        width,
        y,
        footerY,
        outstanding: s.total > 0,
        paymentMethods: s.paymentMethods,
        paymentNote: s.paymentNote,
      });
    } else if (damageRows > 0) {
      // Rows exist but nothing is charged (client replaces the chairs).
      doc
        .font(FONT_BOLD)
        .fontSize(13)
        .fillColor(NAVY)
        .text("TOTAL DUE", left, y + 8, { lineBreak: false });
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
          `Amount due ${mk(s.amountDue)}${
            freeTotalBits.length > 0 ? ` · ${freeTotalBits.join(" · ")}` : ""
          }`,
          left,
          y,
          { width, lineBreak: false, ellipsis: true },
        );
      y += 15;
      drawSettleBlock(doc, {
        left,
        width,
        y,
        footerY,
        outstanding: s.total > 0,
        paymentMethods: s.paymentMethods,
        paymentNote: s.paymentNote,
      });
    } else {
      // Original single-figure layout (no damage rows at all).
      doc
        .font(FONT_BOLD)
        .fontSize(13)
        .fillColor(NAVY)
        .text("AMOUNT DUE", left, y + 8, { lineBreak: false });
      doc
        .font(FONT_BOLD)
        .fontSize(28)
        .fillColor(BLUE)
        .text(mk(s.amountDue), left, y, {
          width,
          align: "right",
          lineBreak: false,
        });
      y += 44;
      if (s.payments > 0) {
        doc
          .font(FONT)
          .fontSize(9)
          .fillColor(SLATE)
          .text(
            `Charges ${mk(s.charges)} · payments received ${mk(s.payments)}`,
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
        footerY,
        outstanding: s.amountDue > 0,
        paymentMethods: s.paymentMethods,
        paymentNote: s.paymentNote,
      });
    }

    // ---- Footer ----------------------------------------------------------
    rule(doc, footerY);
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        `Generated ${toBusinessDate()} · whole Kwacha · Africa/Blantyre`,
        left,
        footerY + 8,
        { width, lineBreak: false },
      );
    doc
      .font(FONT)
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        damageRows > 0
          ? `Total due as of ${asOf}`
          : `Amount due as of ${asOf}`,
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
