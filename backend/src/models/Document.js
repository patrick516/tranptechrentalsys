const mongoose = require("mongoose");

const documentSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
      index: true,
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      default: null,
      index: true,
    },
    // Set on invoice documents so the share endpoint can find the payment
    // (payer phone, amount) that produced it.
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
      index: true,
    },
    // Set on TranpTech Systems documents (quotation/invoice/receipt) so they
    // can be listed against the job they belong to.
    systemJobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SystemJob",
      default: null,
      index: true,
    },
    systemPaymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SystemPayment",
      default: null,
      index: true,
    },
    kind: {
      type: String,
      enum: [
        "NATIONAL_ID",
        "CONTRACT",
        "PAYMENT_PROOF",
        "REPORT_EXPORT",
        "OTHER",
        "INVOICE",
        "AGREEMENT",
        "LETTER",
        "QUOTATION",
        "RECEIPT",
      ],
      required: true,
    },
    // Invoice sharing bookkeeping: when and to which number the PDF was last
    // sent on WhatsApp (used to avoid re-sending on every open).
    sharedAt: { type: Date, default: null },
    sharedToPhone: { type: String, default: "" },
    folder: { type: String, default: "general", trim: true },
    title: { type: String, required: true, trim: true },
    storageProvider: {
      type: String,
      enum: ["CLOUDINARY", "LOCAL"],
      default: "CLOUDINARY",
    },
    publicId: { type: String, default: "" },
    url: { type: String, required: true },
    mimeType: { type: String, default: "application/octet-stream" },
    sizeBytes: { type: Number, default: 0 },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Document", documentSchema);
