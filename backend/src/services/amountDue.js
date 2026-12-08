// Amount due as of today: the whole figure a customer is supposed to pay
// right now — every non-voided charge on the ledger minus confirmed payments
// (the same maths as the portal's balance). The staff may optionally add a
// manual broken-chairs amount (quantity × price typed in the dialog): when the
// client pays for the broken chairs it joins the total, when he replaces them
// himself the line is shown but contributes nothing.
const Customer = require("../models/Customer");
const LedgerEntry = require("../models/LedgerEntry");
const Payment = require("../models/Payment");
const Booking = require("../models/Booking");
const Settings = require("../models/Settings");
const { calcPaymentsTotal, calcBalance } = require("./ledger.calc");
const { toBusinessDate } = require("../utils/dates");
const { normalizePhone } = require("../utils/phone");
const {
  buildAmountDueShareTexts,
  amountDueWaLink,
} = require("./shareTexts");

/**
 * Normalise the manual broken-chairs inputs (qty / price per chair /
 * settlement) coming from the request. Returns null when there is nothing to
 * include — the statement then shows the plain amount due with no
 * broken-chairs section at all.
 *
 * @param {{brokenQty?: unknown, brokenPrice?: unknown, settlement?: string}} input
 * @returns {null | {qty: number, pricePerChair: number, settlement: "PAYS"|"REPLACES", amount: number, charge: number}}
 */
function normalizeBroken(input) {
  const qty = Number(input?.brokenQty);
  if (!Number.isFinite(qty) || qty < 1) return null;
  const pricePerChair = Math.max(0, Math.round(Number(input?.brokenPrice) || 0));
  const settlement = input?.settlement === "REPLACES" ? "REPLACES" : "PAYS";
  const amount = Math.round(qty) * pricePerChair;
  return {
    qty: Math.round(qty),
    pricePerChair,
    settlement,
    amount,
    // The client replaces the chairs himself → the whole line drops out of
    // the total (he provides them in kind instead of paying).
    charge: settlement === "PAYS" ? amount : 0,
  };
}

/**
 * @param {string} customerId
 * @param {object} [brokenInput] manual broken-chairs inputs from the request
 * @returns {Promise<object|null>} summary + prefilled texts, null if no customer
 */
async function getAmountDue(customerId, brokenInput) {
  const customer = await Customer.findById(customerId).lean();
  if (!customer) return null;

  const [entries, payments, bookings, settings] = await Promise.all([
    LedgerEntry.find({ customerId: customer._id }).lean(),
    Payment.find({ customerId: customer._id }).lean(),
    Booking.find({
      customerId: customer._id,
      status: { $in: ["RESERVED", "OUT"] },
    })
      .sort({ startDate: 1 })
      .limit(8)
      .lean(),
    Settings.findOne({ key: "default" }).lean(),
  ]);

  const validEntries = entries.filter((e) => !e.voidedAt);
  const charges = validEntries
    .filter((e) => Number(e.amount) > 0)
    .reduce((sum, e) => sum + Number(e.amount), 0);
  const credits = validEntries
    .filter((e) => Number(e.amount) < 0)
    .reduce((sum, e) => sum + Number(e.amount), 0);
  const paymentsTotal = calcPaymentsTotal(payments);
  // Same number the portal shows everywhere (charges net of payments).
  const amountDue = calcBalance(entries, payments);

  const broken = normalizeBroken(brokenInput);
  const total = amountDue + (broken ? broken.charge : 0);

  const asOf = toBusinessDate();
  const businessName = settings?.businessName || "TranpTech Chair Rentals";

  const primary =
    (customer.contacts || []).find((c) => c.isPrimary) ||
    (customer.contacts || [])[0] ||
    null;
  const phone = normalizePhone(primary?.phone || "") || "";

  const texts = buildAmountDueShareTexts({
    customer,
    amountDue,
    total,
    broken,
    asOf,
    charges,
    credits,
    payments: paymentsTotal,
    businessName,
    paymentMethods: settings?.paymentMethods,
    paymentNote: settings?.paymentNote,
  });

  return {
    customer: {
      _id: String(customer._id),
      code: customer.code,
      name: customer.name,
      area: customer.area || "",
      email: customer.email || "",
    },
    asOf,
    amountDue,
    broken,
    total,
    charges,
    credits,
    payments: paymentsTotal,
    openBookings: bookings.map((b) => ({
      code: b.code,
      startDate: b.startDate,
      endDate: b.endDate,
      status: b.status,
      qty: b.qty,
      venue: b.venue || "",
    })),
    businessName,
    paymentMethods: settings?.paymentMethods || undefined,
    paymentNote: settings?.paymentNote ?? undefined,
    phone,
    waLink: amountDueWaLink(phone, texts.message),
    ...texts,
  };
}

module.exports = { getAmountDue, normalizeBroken };
