const mongoose = require("mongoose");

// Money received against a Systems job. Each confirmed payment gets a
// receipt number (RCT-####) and a generated receipt PDF document.
const systemPaymentSchema = new mongoose.Schema(
  {
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SystemJob",
      required: true,
      index: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SystemClient",
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      validate: {
        validator: (v) => Number.isInteger(v) && v > 0,
        message: "Payment amount must be a positive integer in kwacha",
      },
    },
    paidDate: { type: String, required: true },
    method: {
      type: String,
      enum: ["AIRTEL_MONEY", "MPAMBA", "CASH", "BANK", "OTHER"],
      required: true,
    },
    reference: { type: String, default: "", trim: true },
    payerName: { type: String, default: "", trim: true },
    payerPhone: { type: String, default: "", trim: true },
    receiptNo: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["CONFIRMED", "VOID"],
      default: "CONFIRMED",
      required: true,
    },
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

systemPaymentSchema.index({ paidDate: 1, status: 1 });

module.exports = mongoose.model("SystemPayment", systemPaymentSchema);
