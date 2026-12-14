// Damage & repairs: the persisted per-booking assessment that drives the
// amount-due statement. Staff enter how many chairs are broken / cracked /
// lost, the repair cost or replacement price per chair, and how each row
// settles: the client pays the repair (PAYS_REPAIR), pays the replacement
// (PAYS_REPLACE), replaces the chairs himself (REPLACES), or we waive the
// charge (WAIVED). Saving mirrors every chargeable row into the ledger under
// an idempotent DAMAGE:<assessment>:<item> key, so:
//
//   • editing a row updates its ledger entry → every balance (payments page,
//     statement, reports) recalculates at once;
//   • deleting a row voids its entry — nothing is ever lost, just voided;
//   • re-saving the same rows never duplicates a charge.
//
// The booking return flow seeds rows here too (unreturned → BROKEN at the
// replacement price, damaged → CRACKED at the repair cost) so a return
// immediately shows up on the statement, even before a price is typed in.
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

const SETTLEMENTS = ["PAYS_REPAIR", "PAYS_REPLACE", "REPLACES", "WAIVED"];

const HISTORY_LIMIT = 20;

/** Row settles with money owed: client pays repair or replacement (or the
 *  legacy PAYS value written before the four-way settlement existed). */
function isChargeableSettlement(settlement) {
  return (
    settlement === "PAYS_REPAIR" ||
    settlement === "PAYS_REPLACE" ||
    settlement === "PAYS"
  );
}

/**
 * Canonical settlement for a row. Valid new values pass through; the legacy
 * PAYS (and anything unrecognised) maps by kind — cracked chairs are a
 * repair, broken/lost chairs are a replacement.
 */
function normalizeSettlement(settlement, kind) {
  if (SETTLEMENTS.includes(settlement)) return settlement;
  return kind === "CRACKED" ? "PAYS_REPAIR" : "PAYS_REPLACE";
}

/** Line total for one damage row (whole Kwacha). */
function lineTotal(item) {
  return Math.round(Number(item?.qty) || 0) * Math.round(Number(item?.unitPrice) || 0);
}

/** Chargeable amount: paying rows count, REPLACES/WAIVED rows are free. */
function lineCharge(item) {
  return isChargeableSettlement(item?.settlement) ? lineTotal(item) : 0;
}

/** Human label for a row: "4 broken", "2 cracked (repair)", "1 lost". */
function damageItemLabel(item) {
  const qty = Math.round(Number(item?.qty) || 0);
  const kind = KIND_LABELS[item?.kind] || "chair";
  return `${qty} ${kind} chair${qty === 1 ? "" : "s"}`;
}

/**
 * Defensive normalisation of raw items (query/body payloads, seeds). Drops
 * rows without a usable qty, rounds money, resolves the settlement to one of
 * the four current values (legacy PAYS → kind-based). Pure — safe to unit
 * test.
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
    const settlement = normalizeSettlement(raw.settlement, kind);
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
 *   qtyByKind: Record<string, number>, replaceQty: number,
 *   waivedQty: number, rowCount: number
 * }}
 */
function summarizeDamage(assessments, codeById = {}) {
  const list = (Array.isArray(assessments) ? assessments : []).filter(Boolean);
  const lines = [];
  const qtyByKind = { BROKEN: 0, CRACKED: 0, LOST: 0 };
  let charge = 0;
  let total = 0;
  let replaceQty = 0;
  let waivedQty = 0;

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
        settlement: normalizeSettlement(raw.settlement, raw.kind),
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
      if (item.settlement === "WAIVED") waivedQty += item.qty;
    }
  }

  return {
    lines,
    charge,
    total,
    qtyByKind,
    replaceQty,
    waivedQty,
    rowCount: lines.length,
  };
}

function describeItem(item, booking) {
  const label = damageItemLabel(item);
  const legacyRepair = item.settlement === "PAYS" && item.kind === "CRACKED";
  const what =
    item.settlement === "PAYS_REPAIR" || legacyRepair
      ? "Repair cost"
      : item.settlement === "REPLACES"
        ? "Replacement (client replaces)"
        : item.settlement === "WAIVED"
          ? "Waived (company absorbs)"
          : "Replacement";
  const code = booking?.code ? ` on ${booking.code}` : "";
  return `${what}: ${label} × ${item.unitPrice}${code}`;
}

/** Ledger type for a chargeable row: repairs are DAMAGE_FEE, replacements
 *  (and legacy PAYS on broken/lost chairs) are LOSS_FEE. */
function ledgerTypeFor(item) {
  if (item.settlement === "PAYS_REPAIR") return "DAMAGE_FEE";
  if (item.settlement === "PAYS_REPLACE") return "LOSS_FEE";
  return item.kind === "CRACKED" ? "DAMAGE_FEE" : "LOSS_FEE";
}

function ledgerKeyPrefix(assessmentId) {
  return `DAMAGE:${assessmentId}:`;
}

/**
 * Mirror the assessment's chargeable rows into the ledger. Idempotent: rows
 * are keyed DAMAGE:<assessmentId>:<itemId>, changed amounts are updated in
 * place, removed / REPLACES / WAIVED rows are voided (never deleted).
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
    if (amount <= 0) continue; // REPLACES / WAIVED row → void below if it exists
    keep.add(key);
    const type = ledgerTypeFor(item);
    const description = describeItem(item, booking);
    const found = byKey.get(key);
    if (found) {
      const changed =
        found.amount !== amount ||
        found.type !== type ||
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
              type,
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

  // Rows deleted from the assessment (or switched to REPLACES/WAIVED): void.
  for (const entry of existing) {
    if (keep.has(entry.idempotencyKey) || entry.voidedAt) continue;
    await LedgerEntry.updateOne(
      { _id: entry._id },
      {
        $set: {
          voidedAt: new Date(),
          voidReason: "Damage row removed, waived or set to client-replaces",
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
 * Seed rows from a booking return: unreturned chairs → BROKEN at the
 * replacement price (client pays replacement), damaged chairs → CRACKED at
 * the repair cost (client pays repair). Existing chargeable rows of the same
 * kind absorb the new quantity so a second return never duplicates a line.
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
    const settlement = kind === "CRACKED" ? "PAYS_REPAIR" : "PAYS_REPLACE";
    const existing = (assessment.items || []).find(
      (i) => i.kind === kind && isChargeableSettlement(i.settlement),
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
      settlement,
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
  SETTLEMENTS,
  isChargeableSettlement,
  normalizeSettlement,
  normalizeDamageItems,
  summarizeDamage,
  damageItemLabel,
  lineTotal,
  lineCharge,
  ledgerTypeFor,
  // database flows
  saveAssessment,
  seedAssessmentFromReturn,
  getAssessmentForBooking,
  getDamageForCustomer,
  syncAssessmentLedger,
};
