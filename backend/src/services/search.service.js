// Global search: one query fans out across the collections staff touch daily
// (customers, bookings, payments, ledger, stock, promises) and comes back as
// small, formatted groups ready for the top-bar dropdown.
const Customer = require("../models/Customer");
const Booking = require("../models/Booking");
const Payment = require("../models/Payment");
const LedgerEntry = require("../models/LedgerEntry");
const StockMovement = require("../models/StockMovement");
const PromiseModel = require("../models/Promise");

const DEFAULT_LIMIT = 5;
const MIN_QUERY_LENGTH = 2;

// Literal regex from user input: "C-0003 (Magombo)" must match the same
// text, not be read as regex syntax.
function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function regexFor(q) {
  return new RegExp(escapeRegex(q), "i");
}

// Digit-only forms of the query so phone numbers match regardless of
// formatting: "0995 049 331" also finds "+265995049331" and vice versa.
function digitForms(q) {
  const digits = String(q).replace(/\D/g, "");
  if (digits.length < 4) return [];
  const forms = [digits];
  if (digits.startsWith("0")) forms.push(`265${digits.slice(1)}`);
  if (digits.startsWith("265")) forms.push(`0${digits.slice(3)}`);
  if (digits.startsWith("00265")) forms.push(`0${digits.slice(5)}`);
  return [...new Set(forms)];
}

function amountTerm(q) {
  const digits = String(q).replace(/\D/g, "");
  if (digits.length < 4) return null;
  const amount = Number(digits);
  return Number.isFinite(amount) && amount > 0 ? { amount } : null;
}

function customerFilter(q) {
  const rx = regexFor(q);
  const terms = [
    { code: rx },
    { name: rx },
    { area: rx },
    { "contacts.name": rx },
    { "contacts.phone": rx },
  ];
  for (const form of digitForms(q)) {
    terms.push({ "contacts.phone": new RegExp(escapeRegex(form)) });
  }
  return { $or: terms };
}

function bookingFilter(q, customerIds = []) {
  const rx = regexFor(q);
  const terms = [
    { code: rx },
    { status: rx },
    { startDate: rx },
    { endDate: rx },
    { venue: rx },
  ];
  if (customerIds.length) terms.push({ customerId: { $in: customerIds } });
  return { $or: terms };
}

function paymentFilter(q, customerIds = []) {
  const rx = regexFor(q);
  const terms = [{ reference: rx }, { method: rx }, { status: rx }];
  if (customerIds.length) terms.push({ customerId: { $in: customerIds } });
  const amount = amountTerm(q);
  if (amount) terms.push(amount);
  return { $or: terms };
}

function ledgerFilter(q, customerIds = []) {
  const rx = regexFor(q);
  const terms = [{ description: rx }, { reason: rx }, { type: rx }];
  if (customerIds.length) terms.push({ customerId: { $in: customerIds } });
  const amount = amountTerm(q);
  if (amount) terms.push(amount);
  return { $or: terms };
}

function stockFilter(q) {
  const rx = regexFor(q);
  return { $or: [{ note: rx }, { type: rx }, { date: rx }] };
}

function promiseFilter(q, customerIds = []) {
  const rx = regexFor(q);
  const terms = [{ notes: rx }, { status: rx }, { kind: rx }, { promisedDate: rx }];
  if (customerIds.length) terms.push({ customerId: { $in: customerIds } });
  return { $or: terms };
}

function formatAmount(amount) {
  const value = Number(amount) || 0;
  return `MK ${value.toLocaleString("en-US")}`;
}

function customerLabel(id, namesById) {
  const customer = namesById.get(String(id));
  if (!customer) return "";
  return customer.code ? `${customer.code} · ${customer.name}` : customer.name;
}

function customerName(id, namesById) {
  return namesById.get(String(id))?.name || "";
}

// Rows matched via their own fields (code, reference…) may point at customers
// the first pass never saw — collect those names so titles read properly.
async function resolveCustomerNames(rows, namesById) {
  const missing = new Set();
  for (const row of rows) {
    const id = row?.customerId ? String(row.customerId) : "";
    if (id && !namesById.has(id)) missing.add(id);
  }
  if (!missing.size) return;

  const docs = await Customer.find({ _id: { $in: [...missing] } })
    .select("_id code name")
    .lean();
  for (const doc of docs) {
    namesById.set(String(doc._id), {
      code: doc.code || "",
      name: doc.name || "",
    });
  }
}

function formatCustomerHit(customer) {
  return {
    id: String(customer._id),
    title: customer.name,
    subtitle: [customer.code, customer.type, customer.area]
      .filter(Boolean)
      .join(" · "),
    meta: customer.status || "",
    route: `/customers?open=${encodeURIComponent(String(customer._id))}`,
  };
}

function formatBookingHit(booking, namesById) {
  const name = customerName(booking.customerId, namesById);
  return {
    id: String(booking._id),
    title: [booking.code, name].filter(Boolean).join(" · "),
    subtitle: `${booking.startDate} → ${booking.endDate} · ${booking.qty} chairs`,
    meta: booking.status || "",
    route: `/bookings?q=${encodeURIComponent(booking.code)}`,
  };
}

function formatPaymentHit(payment, namesById) {
  const name = customerName(payment.customerId, namesById);
  const detail = [name, payment.paidDate, payment.reference]
    .filter(Boolean)
    .join(" · ");
  return {
    id: String(payment._id),
    title: `${formatAmount(payment.amount)} · ${payment.method}`,
    subtitle: detail,
    meta: payment.status || "",
    route: `/payments?q=${encodeURIComponent(payment.reference || name || payment.method)}`,
  };
}

function formatLedgerHit(entry, namesById) {
  const name = customerName(entry.customerId, namesById);
  return {
    id: String(entry._id),
    title: entry.description || entry.type,
    subtitle: [entry.type, entry.date, name].filter(Boolean).join(" · "),
    meta: formatAmount(entry.amount),
    route: `/payments?q=${encodeURIComponent(entry.description || entry.type)}`,
  };
}

function formatStockHit(movement) {
  const noun = Number(movement.qty) === 1 ? "chair" : "chairs";
  return {
    id: String(movement._id),
    title: `${movement.type} · ${movement.qty} ${noun}`,
    subtitle: [movement.date, movement.note].filter(Boolean).join(" · "),
    meta: movement.costPerChair ? formatAmount(movement.costPerChair) : "",
    route: `/stock?q=${encodeURIComponent(movement.note || movement.type)}`,
  };
}

function formatPromiseHit(promiseRow, namesById) {
  const name = customerName(promiseRow.customerId, namesById);
  return {
    id: String(promiseRow._id),
    title: [`${promiseRow.kind} promise`, name].filter(Boolean).join(" · "),
    subtitle: [
      `due ${promiseRow.promisedDate}`,
      promiseRow.notes,
    ]
      .filter(Boolean)
      .join(" · "),
    meta: promiseRow.promisedAmount
      ? formatAmount(promiseRow.promisedAmount)
      : promiseRow.status || "",
    route: `/promises?q=${encodeURIComponent(promiseRow.notes || name || promiseRow.kind)}`,
  };
}

async function globalSearch(rawQuery, { limit = DEFAULT_LIMIT } = {}) {
  const q = String(rawQuery ?? "").trim();
  if (q.length < MIN_QUERY_LENGTH) {
    return { query: q, total: 0, groups: [] };
  }

  // One customer pass feeds the booking/payment/ledger/promise lookups.
  const matchingCustomers = await Customer.find(customerFilter(q))
    .select("_id code name type status area")
    .limit(limit)
    .lean();
  const namesById = new Map(
    matchingCustomers.map((c) => [
      String(c._id),
      { code: c.code || "", name: c.name || "" },
    ]),
  );
  const customerIds = matchingCustomers.map((c) => c._id);

  const [bookings, payments, ledgerEntries, movements, promiseRows] =
    await Promise.all([
      Booking.find(bookingFilter(q, customerIds))
        .sort({ startDate: -1, createdAt: -1 })
        .limit(limit)
        .lean(),
      Payment.find(paymentFilter(q, customerIds))
        .sort({ paidDate: -1, createdAt: -1 })
        .limit(limit)
        .lean(),
      LedgerEntry.find(ledgerFilter(q, customerIds))
        .sort({ date: -1, createdAt: -1 })
        .limit(limit)
        .lean(),
      StockMovement.find(stockFilter(q))
        .sort({ date: -1, createdAt: -1 })
        .limit(limit)
        .lean(),
      PromiseModel.find(promiseFilter(q, customerIds))
        .sort({ promisedDate: 1, createdAt: -1 })
        .limit(limit)
        .lean(),
    ]);

  await resolveCustomerNames(
    [...bookings, ...payments, ...ledgerEntries, ...promiseRows],
    namesById,
  );

  const groups = [
    {
      key: "customers",
      label: "Customers",
      items: matchingCustomers.map(formatCustomerHit),
    },
    {
      key: "bookings",
      label: "Bookings",
      items: bookings.map((b) => formatBookingHit(b, namesById)),
    },
    {
      key: "payments",
      label: "Payments",
      items: payments.map((p) => formatPaymentHit(p, namesById)),
    },
    {
      key: "ledger",
      label: "Ledger",
      items: ledgerEntries.map((e) => formatLedgerHit(e, namesById)),
    },
    {
      key: "stock",
      label: "Stock",
      items: movements.map(formatStockHit),
    },
    {
      key: "promises",
      label: "Promises",
      items: promiseRows.map((p) => formatPromiseHit(p, namesById)),
    },
  ].filter((group) => group.items.length > 0);

  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  return { query: q, total, groups };
}

module.exports = {
  MIN_QUERY_LENGTH,
  escapeRegex,
  digitForms,
  customerFilter,
  bookingFilter,
  paymentFilter,
  ledgerFilter,
  stockFilter,
  promiseFilter,
  formatCustomerHit,
  globalSearch,
};
