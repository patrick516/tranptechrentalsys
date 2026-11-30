const mongoose = require("mongoose");

const ledgerEntrySchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      default: null,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    type: {
      type: String,
      enum: [
        "HIRE",
        "LATE_FEE",
        "DAMAGE_FEE",
        "LOSS_FEE",
        "DEPOSIT",
        "ADJUSTMENT",
      ],
      required: true,
    },
    date: { type: String, required: true }, // Business date YYYY-MM-DD
    dueDate: { type: String, required: true }, // Business date YYYY-MM-DD
    qty: { type: Number, default: null },
    unitAmount: { type: Number, default: null },
    amount: { type: Number, required: true }, // Whole MK; negative allowed on ADJUSTMENT/DEPOSIT return
    description: { type: String, default: "", trim: true },
    source: {
      type: String,
      enum: ["SYSTEM", "MANUAL", "RETURN"],
      default: "MANUAL",
    },
    // Only system entries carry a key (e.g. HIRE:<booking>:<date>). Manual
    // entries leave it unset, so they never collide with each other.
    idempotencyKey: { type: String },
    reason: { type: String, default: "", trim: true },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, default: "", trim: true },
    voidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

// Indexes per Section 6.16
ledgerEntrySchema.index({ customerId: 1, date: 1 });
ledgerEntrySchema.index({ bookingId: 1, date: 1 });
// Unique only for real string keys. A plain sparse index still treats null as a
// value, which made the second manual entry fail with a 500 (duplicate key).
ledgerEntrySchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  },
);

module.exports = mongoose.model("LedgerEntry", ledgerEntrySchema);
