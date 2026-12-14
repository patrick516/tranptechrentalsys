const { z } = require("zod");

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

const createBookingSchema = z.object({
  customerId: z.string().trim().min(1),
  startDate: dateStr,
  endDate: dateStr,
  qty: z.number().int().positive(),
  ratePerChairPerDay: z.number().int().nonnegative().optional(),
  // Agreed flat charge per day for customers on member pricing (e.g. a church).
  flatPricePerDay: z.number().int().positive().optional(),
  lateFeePerDay: z.number().int().nonnegative().optional(),
  graceDays: z.number().int().nonnegative().optional(),
  depositHeld: z.number().int().nonnegative().optional().default(0),
  venue: z.string().trim().max(200).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
});

const pickupBookingSchema = z.object({
  pickupDate: dateStr.optional(),
  notes: z.string().trim().max(500).optional().default(""),
});

const returnBookingSchema = z.object({
  returnDate: dateStr.optional(),
  qtyReturned: z.number().int().nonnegative(),
  qtyLost: z.number().int().nonnegative().optional().default(0),
  qtyDamaged: z.number().int().nonnegative().optional().default(0),
  lossFeePerChair: z.number().int().nonnegative().optional().default(0),
  damageFeePerChair: z.number().int().nonnegative().optional().default(0),
  notes: z.string().trim().max(500).optional().default(""),
});

const extendBookingSchema = z.object({
  days: z.number().int().positive(),
  requestedDate: dateStr.optional(),
  notes: z.string().trim().max(500).optional().default(""),
});

const cancelBookingSchema = z.object({
  reason: z.string().trim().max(500).optional().default(""),
});

// One row of the damage assessment: broken/lost chairs carry a replacement
// price, cracked chairs a repair cost; the settlement says who pays —
// PAYS_REPAIR (client pays the repair), PAYS_REPLACE (client pays the
// replacement), REPLACES (client brings chairs, never charged) or WAIVED
// (we absorb it). PAYS is the legacy value and still accepted. `_id` is
// echoed back by the portal so an edit updates the same row (and its ledger
// entry) instead of creating a new one.
const damageItemSchema = z.object({
  _id: z.string().trim().max(40).optional(),
  kind: z.enum(["BROKEN", "CRACKED", "LOST"]),
  qty: z.number().int().min(1).max(10000),
  unitPrice: z.number().int().min(0).max(100000000),
  settlement: z
    .enum(["PAYS_REPAIR", "PAYS_REPLACE", "REPLACES", "WAIVED", "PAYS"])
    .optional(),
  note: z.string().trim().max(300).optional().default(""),
});

// PUT /bookings/:id/damage — replace the whole assessment (empty = clear).
const damageAssessmentSchema = z.object({
  items: z.array(damageItemSchema).max(50).optional().default([]),
});

module.exports = {
  createBookingSchema,
  pickupBookingSchema,
  returnBookingSchema,
  extendBookingSchema,
  cancelBookingSchema,
  damageItemSchema,
  damageAssessmentSchema,
};
