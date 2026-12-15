// Amount due as of today: the whole figure a customer is supposed to pay
// right now — every non-voided charge on the ledger minus confirmed payments
// (the same maths as the portal's balance).
//
// Damage & repairs live on the ledger too: each assessment row (broken /
// cracked / lost chairs, replacement price or repair cost) is mirrored into a
// DAMAGE/LOSS fee entry by services/damage.service.js, so this statement
// simply reports the balance AND breaks the damage rows out for the client to
// see — edit a row anywhere and every figure here follows automatically.
const Customer = require("../models/Customer");
const LedgerEntry = require("../models/LedgerEntry");
const Payment = require("../models/Payment");
const Booking = require("../models/Booking");
const Settings = require("../models/Settings");
const { calcPaymentsTotal, calcBalance } = require("./ledger.calc");
const { getDamageForCustomer } = require("./damage.service");
const { toBusinessDate } = require("../utils/dates");
const { normalizePhone } = require("../utils/phone");
const {
  buildAmountDueShareTexts,
  amountDueWaLink,
} = require("./shareTexts");

const METHOD_LABELS = {
  AIRTEL_MONEY: "Airtel Money",
  MPAMBA: "Mpamba",
  CASH: "Cash",
  BANK: "Bank transfer",
  OTHER: "Other",
};

/** Recent confirmed payments, newest first — the "paid so far" list. */
function buildPaymentList(payments, limit = 6) {
  return (payments || [])
    .filter((p) => p.status !== "VOID")
    .sort((a, b) => String(b.paidDate || "").localeCompare(String(a.paidDate || "")))
    .slice(0, limit)
    .map((p) => ({
      paidDate: p.paidDate || "",
      method: METHOD_LABELS[p.method] || p.method || "",
      amount: Number(p.amount) || 0,
      reference: p.reference || "",
    }));
}

/**
 * @param {string} customerId
 * @returns {Promise<object|null>} summary + prefilled texts, null if no customer
 */
async function getAmountDue(customerId) {
  const customer = await Customer.findById(customerId).lean();
  if (!customer) return null;

  const [entries, payments, bookings, settings, damage, assessable] =
    await Promise.all([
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
      getDamageForCustomer(customer._id),
      // Bookings staff may attach damage rows to: open ones plus recently
      // returned ones (broken chairs often surface after the return).
      Booking.find({
        customerId: customer._id,
        status: { $in: ["RESERVED", "OUT", "RETURNED"] },
      })
        .sort({ startDate: -1 })
        .limit(10)
        .select("code status qty startDate endDate")
        .lean(),
    ]);

  const validEntries = entries.filter((e) => !e.voidedAt);
  const charges = validEntries
    .filter((e) => Number(e.amount) > 0)
    .reduce((sum, e) => sum + Number(e.amount), 0);
  const credits = validEntries
    .filter((e) => Number(e.amount) < 0)
    .reduce((sum, e) => sum + Number(e.amount), 0);
  // Every live ledger line so the dialog can list them with waive/void
  // actions. `managed` marks damage-row entries — those are edited through
  // the damage rows, never voided directly (a save would restore them).
  const chargeLines = validEntries
    .map((e) => ({
      _id: String(e._id),
      bookingId: e.bookingId ? String(e.bookingId) : null,
      type: e.type,
      date: e.date ? String(e.date).slice(0, 10) : "",
      amount: Number(e.amount) || 0,
      description: e.description || "",
      managed: String(e.idempotencyKey || "").startsWith("DAMAGE:"),
    }))
    .sort(
      (a, b) =>
        Number(b.amount > 0) - Number(a.amount > 0) ||
        b.date.localeCompare(a.date),
    );
  const paymentsTotal = calcPaymentsTotal(payments);
  // Same number the portal shows everywhere (charges net of payments).
  // Damage charges are already inside — they were posted when the rows were
  // saved — so `total` never double-counts them.
  const amountDue = calcBalance(entries, payments);
  const damageSummary = damage.summary;
  const total = amountDue;
  const withoutDamage = amountDue - damageSummary.charge;

  const asOf = toBusinessDate();
  const businessName = settings?.businessName || "TranpTech Chair Rentals";

  const primary =
    (customer.contacts || []).find((c) => c.isPrimary) ||
    (customer.contacts || [])[0] ||
    null;
  const phone = normalizePhone(primary?.phone || "") || "";

  const paymentList = buildPaymentList(payments);

  const texts = buildAmountDueShareTexts({
    customer,
    amountDue,
    total,
    withoutDamage,
    damage: damageSummary,
    asOf,
    charges,
    credits,
    payments: paymentsTotal,
    paymentList,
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
    // Damage & repairs breakdown (already included in amountDue).
    damage: damageSummary,
    withoutDamage,
    total,
    charges,
    credits,
    chargeLines,
    payments: paymentsTotal,
    paymentList,
    openBookings: bookings.map((b) => ({
      code: b.code,
      startDate: b.startDate,
      endDate: b.endDate,
      status: b.status,
      qty: b.qty,
      venue: b.venue || "",
    })),
    // Bookings the damage editor can target (open + returned).
    assessableBookings: assessable.map((b) => ({
      _id: String(b._id),
      code: b.code,
      status: b.status,
      qty: b.qty,
      startDate: b.startDate,
      endDate: b.endDate,
    })),
    damageDefaults: {
      brokenPrice: Number(settings?.brokenChairPriceDefault) || 0,
      repairCost: Number(settings?.repairCostPerChairDefault) || 0,
    },
    businessName,
    paymentMethods: settings?.paymentMethods || undefined,
    paymentNote: settings?.paymentNote ?? undefined,
    logoUrl: settings?.branding?.rentalsLogoUrl || "",
    address: settings?.contact?.address || undefined,
    phone,
    waLink: amountDueWaLink(phone, texts.message),
    ...texts,
  };
}

module.exports = { getAmountDue, buildPaymentList };
