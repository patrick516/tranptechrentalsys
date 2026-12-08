// Prefilled outreach texts so WhatsApp, email and the portal's copy boxes
// always carry the same numbers as the generated documents. Every share
// endpoint returns these alongside the wa.me / mailto links.
const { buildWhatsAppLink } = require("./whatsapp/link");

const BUSINESS_DEFAULT = "TranpTech Chair Rentals";
const PAYMENT_METHODS = "Airtel Money · Mpamba · Cash · Bank transfer";
const PAYMENT_NOTE_DEFAULT = "payment is required before chair pickup.";

// Fallbacks used when settings carry no payment details yet (docs written
// before the Payments section existed, or unit tests without settings).
const PAYMENT_METHODS_DEFAULT = {
  airtelMoney: { enabled: true, number: "", accountName: "" },
  mpamba: { enabled: true, number: "", accountName: "" },
  cash: { enabled: true },
  banks: [],
};

function mk(value) {
  return `MK ${Number(value || 0).toLocaleString("en-US")}`;
}

function buildMailLink(subject, body) {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Compact single-line label: "Airtel Money 099… · Mpamba 088… · Cash · Bank transfer: NBS 123456". */
function getPaymentMethodsLabel(paymentMethods) {
  const pm = { ...PAYMENT_METHODS_DEFAULT, ...(paymentMethods || {}) };
  const parts = [];
  if (pm.airtelMoney?.enabled !== false) {
    const n = (pm.airtelMoney?.number || "").trim();
    parts.push(n ? `Airtel Money ${n}` : "Airtel Money");
  }
  if (pm.mpamba?.enabled !== false) {
    const n = (pm.mpamba?.number || "").trim();
    parts.push(n ? `Mpamba ${n}` : "Mpamba");
  }
  if (pm.cash?.enabled !== false) parts.push("Cash");
  const banks = (pm.banks || []).filter(
    (b) => (b?.bankName || "").trim() || (b?.accountNumber || "").trim(),
  );
  if (banks.length > 0) {
    const list = banks
      .map((b) => {
        const name = (b.bankName || "").trim();
        const acc = (b.accountNumber || "").trim();
        return [name, acc].filter(Boolean).join(" ");
      })
      .filter(Boolean)
      .join(", ");
    parts.push(list ? `Bank transfer: ${list}` : "Bank transfer");
  }
  return parts.length > 0 ? parts.join(" · ") : PAYMENT_METHODS;
}

/** One line per enabled method with its details — for the PDF details block. */
function getPaymentDetailLines(paymentMethods) {
  const pm = { ...PAYMENT_METHODS_DEFAULT, ...(paymentMethods || {}) };
  const lines = [];
  const moneyLine = (label, method) => {
    if (!method || method.enabled === false) return;
    const number = (method.number || "").trim();
    const accountName = (method.accountName || "").trim();
    const detail = [number, accountName].filter(Boolean).join(" — ");
    lines.push(detail ? `${label}: ${detail}` : label);
  };
  moneyLine("Airtel Money", pm.airtelMoney);
  moneyLine("Mpamba", pm.mpamba);
  if (pm.cash?.enabled !== false) lines.push("Cash");
  for (const b of pm.banks || []) {
    const bankName = (b?.bankName || "").trim();
    const accountNumber = (b?.accountNumber || "").trim();
    const accountName = (b?.accountName || "").trim();
    if (!bankName && !accountNumber) continue;
    const detail = [accountNumber, accountName].filter(Boolean).join(" — ");
    lines.push(detail ? `${bankName}: ${detail}` : bankName || accountNumber);
  }
  return lines;
}

/** The pickup-payment sentence; empty string hides it (settings can clear it). */
function getPaymentNote(paymentNote) {
  const note = String(paymentNote ?? PAYMENT_NOTE_DEFAULT).trim();
  if (!note) return "";
  return /[.!?]$/.test(note) ? note : `${note}.`;
}

/** WhatsApp + email texts for a payment invoice. */
function buildInvoiceShareTexts({
  customer,
  payment,
  invoiceNumber,
  businessName = BUSINESS_DEFAULT,
}) {
  const name = customer?.name || "there";
  const amount = mk(payment?.amount);
  const date = payment?.paidDate || "";
  const reference = payment?.reference || "";

  const message = `Hello ${name}, your invoice ${invoiceNumber} for ${amount}${
    date ? ` dated ${date}` : ""
  } is ready. Thank you — ${businessName}.`;

  const emailSubject = `${invoiceNumber} — ${businessName}`;
  const emailBody = [
    `Hello ${name},`,
    "",
    `Please find invoice ${invoiceNumber} for ${amount}${
      date ? `, dated ${date}` : ""
    }.`,
    reference ? `Reference: ${reference}.` : "",
    "",
    "The invoice PDF is attached when sent from the portal, or available under Files → Invoices in the TranpTech portal.",
    "",
    "Thank you,",
    businessName,
  ]
    .filter((line, i, arr) => !(line === "" && arr[i - 1] === ""))
    .join("\n");

  return {
    message,
    emailSubject,
    emailBody,
    emailLink: buildMailLink(emailSubject, emailBody),
  };
}

/** WhatsApp + email texts for the amount-due statement.
 *  When broken chairs are included the texts carry both figures: the plain
 *  amount due and the total the client is actually asked to settle.
 *  Payment details and the pickup-payment note come from Settings. */
function buildAmountDueShareTexts({
  customer,
  amountDue,
  total,
  broken = null,
  asOf,
  charges = 0,
  credits = 0,
  payments = 0,
  businessName = BUSINESS_DEFAULT,
  paymentMethods = PAYMENT_METHODS_DEFAULT,
  paymentNote = PAYMENT_NOTE_DEFAULT,
}) {
  const name = customer?.name || "there";
  const code = customer?.code ? ` (${customer.code})` : "";
  const due = mk(amountDue);
  const grand = mk(total ?? amountDue);
  const label = getPaymentMethodsLabel(paymentMethods);
  const note = getPaymentNote(paymentNote);
  const settle = note
    ? `Kindly settle by ${label} — ${note}`
    : `Kindly settle by ${label}.`;
  const capitalizedNote = note
    ? note.charAt(0).toUpperCase() + note.slice(1)
    : "";

  let message;
  if (broken && broken.settlement === "PAYS") {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${due} without broken chairs, or ${grand} with ${broken.qty} broken chair${broken.qty === 1 ? "" : "s"} included (${broken.qty} × ${mk(broken.pricePerChair)} = ${mk(broken.amount)}). ${settle} Thank you — ${businessName}.`;
  } else if (broken) {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${grand}. Note: ${broken.qty} broken chair${broken.qty === 1 ? "" : "s"} to be replaced by you — not charged. ${settle} Thank you — ${businessName}.`;
  } else {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${due}. ${settle} Thank you — ${businessName}.`;
  }

  const emailSubject = `Amount due as of ${asOf} — ${
    customer?.code ? `${customer.code} · ` : ""
  }${customer?.name || ""}`.trim();
  const brokenLines = broken
    ? broken.settlement === "PAYS"
      ? [
          `  Broken chairs (${broken.qty}): ${mk(broken.amount)}  (${broken.qty} × ${mk(broken.pricePerChair)})`,
          `  TOTAL WITH BROKEN CHAIRS: ${grand}`,
        ]
      : [
          `  Broken chairs (${broken.qty}): replaced by the client — not charged`,
          `  TOTAL DUE:              ${grand}`,
        ]
    : [];
  const bodyLines = [
    `Hello ${name},`,
    "",
    `Your account balance as of ${asOf}:`,
    `  Charges to date:        ${mk(charges)}`,
    credits
      ? `  Adjustments & waivers: ${
          credits < 0 ? `− ${mk(Math.abs(credits))}` : mk(credits)
        }`
      : null,
    `  Payments received:      ${mk(payments)}`,
    `  AMOUNT DUE:             ${due}`,
    ...brokenLines,
    "",
    `Pay by ${label}. ${capitalizedNote}`.trim(),
    "",
    "Thank you,",
    businessName,
  ].filter((line) => line !== null);
  const emailBody = bodyLines.join("\n");

  return {
    message,
    emailSubject,
    emailBody,
    emailLink: buildMailLink(emailSubject, emailBody),
  };
}

function amountDueWaLink(phone, message) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  return buildWhatsAppLink(digits, message);
}

module.exports = {
  BUSINESS_DEFAULT,
  PAYMENT_METHODS,
  PAYMENT_NOTE_DEFAULT,
  getPaymentMethodsLabel,
  getPaymentDetailLines,
  getPaymentNote,
  buildInvoiceShareTexts,
  buildAmountDueShareTexts,
  buildMailLink,
  amountDueWaLink,
};
