// Prefilled outreach texts so WhatsApp, email and the portal's copy boxes
// always carry the same numbers as the generated documents. Every share
// endpoint returns these alongside the wa.me / mailto links.
const { buildWhatsAppLink } = require("./whatsapp/link");

const BUSINESS_DEFAULT = "TranpTech Chair Rentals";
const PAYMENT_METHODS = "Airtel Money · Mpamba · Cash · Bank transfer";

function mk(value) {
  return `MK ${Number(value || 0).toLocaleString("en-US")}`;
}

function buildMailLink(subject, body) {
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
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
 *  amount due and the total the client is actually asked to settle. */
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
}) {
  const name = customer?.name || "there";
  const code = customer?.code ? ` (${customer.code})` : "";
  const due = mk(amountDue);
  const grand = mk(total ?? amountDue);

  let message;
  if (broken && broken.settlement === "PAYS") {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${due} without broken chairs, or ${grand} with ${broken.qty} broken chair${broken.qty === 1 ? "" : "s"} included (${broken.qty} × ${mk(broken.pricePerChair)} = ${mk(broken.amount)}). Kindly settle by ${PAYMENT_METHODS} — payment is required before chair pickup. Thank you — ${businessName}.`;
  } else if (broken) {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${grand}. Note: ${broken.qty} broken chair${broken.qty === 1 ? "" : "s"} to be replaced by you — not charged. Kindly settle by ${PAYMENT_METHODS} — payment is required before chair pickup. Thank you — ${businessName}.`;
  } else {
    message = `Hello ${name}${code}, your amount due as of ${asOf} is ${due}. Kindly settle by ${PAYMENT_METHODS} — payment is required before chair pickup. Thank you — ${businessName}.`;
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
    `Pay by ${PAYMENT_METHODS}. Payment is required before chair pickup.`,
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
  buildInvoiceShareTexts,
  buildAmountDueShareTexts,
  buildMailLink,
  amountDueWaLink,
};
