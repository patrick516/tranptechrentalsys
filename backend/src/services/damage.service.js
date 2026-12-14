// Damage & repairs: the persisted per-booking assessment that drives the
// amount-due statement. Staff enter how many chairs are broken / cracked /
// lost, the replacement price or repair cost per chair and whether the client
// PAYS or REPLACES them; saving mirrors every chargeable row into the ledger
// under an idempotent DAMAGE:<assessment>:<item> key, so:
//
//   • editing a row updates its ledger entry → every balance (payments page,
//     statement, reports) recalculates at once;
//   • deleting a row voids its entry — nothing is ever lost, just voided;
//   • re-saving the same rows never duplicates a charge.
//
// The booking return flow seeds rows here too (lost → LOST, damaged → CRACKED)
// so a return immediately shows up on the statement, even before a price is
// typed in.
const DamageAssessment = require("../models/DamageAssessment");
const LedgerEntry = require("../models/LedgerEntry");
const Booking = require("../models/Booking");
const Settings = require("../models/Settings");
const { AppError } = require("../middleware/errors");
const { toBusinessDate } = require("../utils/dates");
const { writeAuditLog } = require("../utils/audit");

const KIND_LABELS = {
  BROKEN: "broken",
  CRACKED: "cracked",
  LOST: "lost",
};

const HISTORY_LIMIT = 20;

/** Line total for one damage row (whole Kwacha). */
function lineTotal(item) {
  return Math.round(Number(item?.qty) || 0) * Math.round(Number(item?.unitPrice) || 0);
}

/** Chargeable amount: PAYS rows count, REPLACES rows are shown but free. */
function lineCharge(item) {
  return item?.settlement === "REPLACES" ? 0 : lineTotal(item);
}

/** Human label for a row: "4 broken", "2 cracked (repair)", "1 lost". */
function damageItemLabel(item) {
  const qty = Math.round(Number(item?.qty) || 0);
  const kind = KIND_LABELS[item?.kind] || "chair";
  return `${qty} ${kind} chair${qty === 1 ? "" : "s"}`;
}

/**
 * Defensive normalisation of raw items (query/body payloads, seeds). Drops
 * rows without a usable qty, rounds money, defaults settlement to PAYS.
 * Pure — safe to unit test.
 *
 * @param {unknown} input array of raw rows
 * @returns {{kind: string, qty: number, unitPrice: number, settlement: string, note: string}[]}
 */
function normalizeDamageItems(input) {
  if (!Array.isArray(input)) return [];
  const items = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const kind = ["BROKEN", "CRACKED", "LOST"].includes(raw.kind)
      ? raw.kind
      : null;
    if (!kind) continue;
    const qty = Math.round(Number(raw.qty));
    if (!Number.isFinite(qty) || qty < 1) continue;
    const unitPrice = Math.max(0, Math.round(Number(raw.unitPrice) || 0));
    const settlement = raw.settlement === "REPLACES" ? "REPLACES" : "PAYS";
    const note = String(raw.note || "").trim().slice(0, 300);
    // Echoed ids keep the row (and its ledger entry) stable across edits;
    // anything that is not a real ObjectId starts a fresh row instead.
    const id =
      typeof raw._id === "string" && /^[a-f\d]{24}$/i.test(raw._id)
        ? { _id: raw._id }
        : {};
    items.push({ ...id, kind, qty, unitPrice, settlement, note });
  }
  return items;
}

/**
 * Customer-level damage summary built from lean assessments. Pure — the
 * booking codes are passed in so tests never touch the database.
 *
 * @param {object[]} assessments lean DamageAssessment docs (or null)
 * @param {Record<string,string>} [codeById] bookingId → "B-0001"
 * @returns {{
 *   lines: object[], charge: number, total: number,
 *   qtyByKind: Record<string, number>, replaceQty: number, rowCount: number
 * }}
 */
function summarizeDamage(assessments, codeById = {}) {
  const list = (Array.isArray(assessments) ? assessments : []).filter(Boolean);
  const lines = [];
  const qtyByKind = { BROKEN: 0, CRACKED: 0, LOST: 0 };
  let charge = 0;
  let total = 0;
  let replaceQty = 0;

  for (const a of list) {
    const bookingCode = codeById[String(a.bookingId)] || "";
    for (const raw of a.items || []) {
      const item = {
        id: raw._id ? String(raw._id) : "",
        bookingId: String(a.bookingId),
        bookingCode,
        kind: raw.kind,
        qty: Math.round(Number(raw.qty) || 0),
        unitPrice: Math.round(Number(raw.unitPrice) || 0),
        settlement: raw.settlement === "REPLACES" ? "REPLACES" : "PAYS",
        note: raw.note || "",
      };
      item.amount = lineTotal(item);
      item.charge = lineCharge(item);
      if (item.qty < 1) continue;
      lines.push(item);
      charge += item.charge;
      total += item.amount;
      qtyByKind[item.kind] = (qtyByKind[item.kind] || 0) + item.qty;
      if (item.settlement === "REPLACES") replaceQty += item.qty;
    }
  }

  return { lines, charge, total, qtyByKind, replaceQty, rowCount: lines.length };
}

function describeItem(item, booking) {
  const label = damageItemLabel(item);
  const what =
    item.kind === "CRACKED"
      ? "Repair cost"
      : item.settlement === "REPLACES"
        ? "Replacement (client replaces)"
        : "Replacement";
  const code = booking?.code ? ` on ${booking.code}` : "";
  return `${what}: ${label} × ${item.unitPrice}${code}`;
}

function ledgerKeyPrefix(assessmentId) {
  return `DAMAGE:${assessmentId}:`;
}

/**
 * Mirror the assessment's chargeable rows into the ledger. Idempotent: rows
 * are keyed DAMAGE:<assessmentId>:<itemId>, changed amounts are updated in
 * place, removed or REPLACES rows are voided (never deleted).
 */
async function syncAssessmentLedger({ assessment, booking, user = null, source = "MANUAL" }) {
  const prefix = ledgerKeyPrefix(assessment._id);
  const existing = await LedgerEntry.find({
    idempotencyKey: { $regex: `^${prefix}` },
  }).lean();
  const byKey = new Map(existing.map((e) => [e.idempotencyKey, e]));

  const today = toBusinessDate();
  const keep = new Set();

  for (const item of assessment.items || []) {
    const key = `${prefix}${item._id}`;
    const amount = lineCharge(item);
    if (amount <= 0) continue; // REPLACES or free row → void below if it exists
    keep.add(key);
    const type = item.kind === "CRACKED" ? "DAMAGE_FEE" : "LOSS_FEE";
    const description = describeItem(item, booking);
    const found = byKey.get(key);
    if (found) {
      const changed =
        found.amount !== amount ||
        found.qty !== item.qty ||
        found.unitAmount !== item.unitPrice ||
        found.description !== description ||
        Boolean(found.voidedAt);
      if (changed) {
        await LedgerEntry.updateOne(
          { _id: found._id },
          {
            $set: {
              amount,
              qty: item.qty,
              unitAmount: item.unitPrice,
              description,
              voidedAt: null,
              voidReason: "",
              voidedBy: null,
            },
          },
        );
      }
    } else {
      await LedgerEntry.create({
        bookingId: booking._id,
        customerId: assessment.customerId,
        type,
        date: today,
        dueDate: today,
        qty: item.qty,
        unitAmount: item.unitPrice,
        amount,
        description,
        source,
        idempotencyKey: key,
        createdBy: user?._id || null,
      });
    }
  }

  // Rows deleted from the assessment (or switched to REPLACES): void only.
  for (const entry of existing) {
    if (keep.has(entry.idempotencyKey) || entry.voidedAt) continue;
    await LedgerEntry.updateOne(
      { _id: entry._id },
      {
        $set: {
          voidedAt: new Date(),
          voidReason: "Damage row removed or set to client-replaces",
          voidedBy: user?._id || null,
        },
      },
    );
  }
}

/**
 * Create or replace the assessment for a booking and sync the ledger.
 *
 * @param {string} bookingId
 * @param {unknown} itemsInput raw rows from the request
 * @param {object|null} user acting user (for history/audit)
 * @param {object|null} req express request (audit log)
 * @param {object} [opts] { note, source }
 * @returns {Promise<{assessment: object, summary: object, booking: object}>}
 */
async function saveAssessment(bookingId, itemsInput, user = null, req = null, opts = {}) {
  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new AppError("Booking not found", 404, "NOT_FOUND");
  }

  const items = normalizeDamageItems(itemsInput);
  let assessment = await DamageAssessment.findOne({ bookingId: booking._id });
  if (!assessment) {
    assessment = new DamageAssessment({
      bookingId: booking._id,
      customerId: booking.customerId,
      items: [],
    });
  }

  assessment.items = items;
  assessment.history = [
    {
      at: new Date(),
      by: user?._id || null,
      note: String(opts.note || "Assessment updated").slice(0, 300),
      // Snapshot without live row ids — history is immutable record keeping.
      items: items.map(({ _id, ...rest }) => ({ ...rest })),
    },
    ...(assessment.history || []),
  ].slice(0, HISTORY_LIMIT);
  assessment.updatedBy = user?._id || null;

  await assessment.save();
  await syncAssessmentLedger({
    assessment,
    booking,
    user,
    source: opts.source === "RETURN" ? "RETURN" : "MANUAL",
  });

  const codeById = { [String(booking._id)]: booking.code };
  const summary = summarizeDamage([assessment.toObject()], codeById);

  await writeAuditLog({
    userId: user?._id || null,
    action: "DAMAGE_ASSESSMENT_SAVED",
    entityType: "BOOKING",
    entityId: booking._id,
    after: {
      rows: items.length,
      charge: summary.charge,
      items: items.map((i) => ({
        kind: i.kind,
        qty: i.qty,
        unitPrice: i.unitPrice,
        settlement: i.settlement,
      })),
    },
    req,
  });

  return { assessment: assessment.toObject(), summary, booking };
}

/**
 * Seed rows from a booking return: unreturned chairs → BROKEN (replacement
 * price, the "broken chairs" the client pays for), damaged chairs → CRACKED
 * (repair cost). Existing rows of the same kind absorb the new quantity so a
 * second return never duplicates a line.
 *
 * @returns {Promise<object|null>} the assessment (or null when nothing to seed)
 */
async function seedAssessmentFromReturn(booking, payload, user = null, req = null) {
  const lost = Number(payload.qtyLost) || 0;
  const damaged = Number(payload.qtyDamaged) || 0;
  if (lost <= 0 && damaged <= 0) return null;

  const settings = await Settings.findOne({ key: "default" }).lean();
  const defaultBroken = Number(settings?.brokenChairPriceDefault) || 0;
  const defaultRepair = Number(settings?.repairCostPerChairDefault) || 0;

  let assessment = await DamageAssessment.findOne({ bookingId: booking._id });
  if (!assessment) {
    assessment = new DamageAssessment({
      bookingId: booking._id,
      customerId: booking.customerId,
      items: [],
    });
  }

  const ensureRow = (kind, qty, explicitPrice, defaultPrice) => {
    const price = Number(explicitPrice) > 0 ? Number(explicitPrice) : defaultPrice;
    const existing = (assessment.items || []).find(
      (i) => i.kind === kind && i.settlement === "PAYS",
    );
    if (existing) {
      existing.qty += qty;
      if (Number(explicitPrice) > 0) existing.unitPrice = Number(explicitPrice);
      return;
    }
    assessment.items.push({
      kind,
      qty,
      unitPrice: Math.max(0, Math.round(price)),
      settlement: "PAYS",
      note: "",
    });
  };

  if (lost > 0) ensureRow("BROKEN", lost, payload.lossFeePerChair, defaultBroken);
  if (damaged > 0) ensureRow("CRACKED", damaged, payload.damageFeePerChair, defaultRepair);

  assessment.history = [
    {
      at: new Date(),
      by: user?._id || null,
      note: `Return: ${lost} broken/unreturned, ${damaged} cracked chairs`,
      items: assessment.items.map((i) => ({
        kind: i.kind,
        qty: i.qty,
        unitPrice: i.unitPrice,
        settlement: i.settlement,
        note: i.note || "",
      })),
    },
    ...(assessment.history || []),
  ].slice(0, HISTORY_LIMIT);
  assessment.updatedBy = user?._id || null;

  await assessment.save();
  await syncAssessmentLedger({
    assessment,
    booking,
    user,
    source: "RETURN",
  });
  return assessment;
}

/** One booking's assessment (lean) or null. */
async function getAssessmentForBooking(bookingId) {
  return DamageAssessment.findOne({ bookingId }).lean();
}

/**
 * All of a customer's assessments joined with booking codes — the shape the
 * amount-due statement consumes.
 *
 * @returns {Promise<{assessments: object[], codeById: Record<string,string>, summary: object}>}
 */
async function getDamageForCustomer(customerId) {
  const assessments = await DamageAssessment.find({ customerId }).lean();
  if (assessments.length === 0) {
    return { assessments: [], codeById: {}, summary: summarizeDamage([]) };
  }
  const bookingIds = assessments.map((a) => a.bookingId);
  const bookings = await Booking.find({ _id: { $in: bookingIds } })
    .select("code")
    .lean();
  const codeById = {};
  for (const b of bookings) codeById[String(b._id)] = b.code;
  return {
    assessments,
    codeById,
    summary: summarizeDamage(assessments, codeById),
  };
}

module.exports = {
  // pure helpers (unit-tested without a database)
  KIND_LABELS,
  normalizeDamageItems,
  summarizeDamage,
  damageItemLabel,
  lineTotal,
  lineCharge,
  // database flows
  saveAssessment,
  seedAssessmentFromReturn,
  getAssessmentForBooking,
  getDamageForCustomer,
  syncAssessmentLedger,
};
