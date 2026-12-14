// Persisted damage assessment for one booking: every chair the client broke,
// cracked or lost, what each kind costs (replacement price or repair cost) and
// how it settles — client pays repair, client pays replacement, client
// replaces the chairs himself, or we waive the charge. The amount-due
// statement reads these rows, and every chargeable row (PAYS_REPAIR /
// PAYS_REPLACE, plus legacy PAYS) is mirrored into the ledger
// (idempotencyKey DAMAGE:<assessment>:<item>) so one balance drives the whole
// portal. Editing a row updates its ledger entry — totals recalculate
// everywhere at once.
const mongoose = require("mongoose");

const damageItemSchema = new mongoose.Schema(
  {
    // BROKEN/LOST → replacement price, CRACKED → repair cost.
    kind: {
      type: String,
      enum: ["BROKEN", "CRACKED", "LOST"],
      required: true,
    },
    qty: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    // PAYS_REPAIR / PAYS_REPLACE → charged on the statement; REPLACES /
    // WAIVED → shown but never charged. PAYS is the legacy value (pre-4-way
    // settlement) and stays valid so old rows and history keep saving.
    settlement: {
      type: String,
      enum: ["PAYS_REPAIR", "PAYS_REPLACE", "REPLACES", "WAIVED", "PAYS"],
      default: "PAYS",
    },
    note: { type: String, default: "", trim: true },
  },
  { _id: true },
);

const damageAssessmentSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
      unique: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    items: { type: [damageItemSchema], default: [] },
    // Newest-first snapshots of every save so a disputed edit can be traced.
    history: {
      type: [
        {
          at: { type: Date, default: Date.now },
          by: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
          },
          note: { type: String, default: "", trim: true },
          items: { type: [damageItemSchema], default: [] },
        },
      ],
      default: [],
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

damageAssessmentSchema.index({ customerId: 1 });

module.exports = mongoose.model("DamageAssessment", damageAssessmentSchema);
