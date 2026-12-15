const mongoose = require("mongoose");

// One piece of work for a Systems client: quoted amount (what we charged),
// status through the pipeline, and the quotation/invoice numbers generated
// for it. Payments live in SystemPayment and roll up to charged/paid/balance.
const systemJobSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, trim: true },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SystemClient",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["QUOTED", "IN_PROGRESS", "COMPLETED", "BILLED", "CANCELLED"],
      default: "QUOTED",
      required: true,
      index: true,
    },
    // What we charged the client for the whole job (whole Kwacha).
    quotedAmount: {
      type: Number,
      required: true,
      validate: {
        validator: (v) => Number.isInteger(v) && v >= 0,
        message: "Quoted amount must be a non-negative integer in kwacha",
      },
    },
    startDate: { type: String, default: "", trim: true },
    dueDate: { type: String, default: "", trim: true },
    completedDate: { type: String, default: "", trim: true },
    quotationNo: { type: String, default: "", trim: true },
    invoiceNo: { type: String, default: "", trim: true },
    notes: { type: String, default: "", trim: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

systemJobSchema.index({ clientId: 1, createdAt: -1 });
systemJobSchema.index({ title: 1 });

module.exports = mongoose.model("SystemJob", systemJobSchema);
