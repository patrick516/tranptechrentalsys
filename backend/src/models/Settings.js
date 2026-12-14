const mongoose = require("mongoose");

const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    businessName: {
      type: String,
      default: "TranpTech Chair Rentals",
      trim: true,
    },
    ratePerChairPerDay: { type: Number, default: 400 },
    lateFeePerDay: { type: Number, default: 2000 },
    graceDays: { type: Number, default: 0 },
    // Default prices the damage-assessment rows prefill with: the replacement
    // price of a broken/lost chair and the repair cost of a cracked one.
    // Staff can override them per row on every assessment.
    brokenChairPriceDefault: { type: Number, default: 0, min: 0 },
    repairCostPerChairDefault: { type: Number, default: 0, min: 0 },
    depositRequiredDefault: { type: Boolean, default: false },
    smsDailyCap: { type: Number, default: 100 },
    smsMode: { type: String, enum: ["live", "log"], default: "log" },
    // Monotonic counter for invoice numbers (INV-0001, INV-0002, …),
    // incremented atomically when a payment records its invoice.
    invoiceSeq: { type: Number, default: 0 },
    phonePrefixes: {
      AIRTEL: { type: [String], default: ["+26599"] },
      TNM: { type: [String], default: ["+26588"] },
    },
    // Payment details printed on statements, invoices and share texts.
    // Empty numbers still show the method name; an empty paymentNote hides
    // the "payment is required before chair pickup." sentence everywhere.
    paymentMethods: {
      airtelMoney: {
        enabled: { type: Boolean, default: true },
        number: { type: String, default: "", trim: true },
        accountName: { type: String, default: "", trim: true },
      },
      mpamba: {
        enabled: { type: Boolean, default: true },
        number: { type: String, default: "", trim: true },
        accountName: { type: String, default: "", trim: true },
      },
      cash: {
        enabled: { type: Boolean, default: true },
      },
      // Two or more banks are allowed — each entry is one bank account.
      banks: {
        type: [
          {
            bankName: { type: String, default: "", trim: true },
            accountName: { type: String, default: "", trim: true },
            accountNumber: { type: String, default: "", trim: true },
          },
        ],
        default: [],
      },
    },
    paymentNote: {
      type: String,
      default: "payment is required before chair pickup.",
      trim: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Settings", settingsSchema);
