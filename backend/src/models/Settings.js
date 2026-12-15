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
    // Counters for rentals receipts and the TranpTech Systems documents.
    receiptSeq: { type: Number, default: 0 },
    systemQuoteSeq: { type: Number, default: 0 },
    systemInvoiceSeq: { type: Number, default: 0 },
    systemReceiptSeq: { type: Number, default: 0 },
    // Branding assets uploaded from Settings — stored on Cloudinary (or local
    // disk when the keys are missing) and used by PDFs, the portal chrome and
    // the poster designer instead of files shipped inside the repo.
    branding: {
      rentalsLogoUrl: { type: String, default: "", trim: true },
      rentalsLogoPublicId: { type: String, default: "", trim: true },
      systemsLogoUrl: { type: String, default: "", trim: true },
      systemsLogoPublicId: { type: String, default: "", trim: true },
      groupLogoUrl: { type: String, default: "", trim: true },
      groupLogoPublicId: { type: String, default: "", trim: true },
      signatureUrl: { type: String, default: "", trim: true },
      signaturePublicId: { type: String, default: "", trim: true },
    },
    // Contact block printed on documents and pre-filled in the poster designer.
    contact: {
      phone: { type: String, default: "+265 995 049 331", trim: true },
      phone2: { type: String, default: "", trim: true },
      whatsapp: { type: String, default: "+265 995 049 331", trim: true },
      email: { type: String, default: "", trim: true },
      website: { type: String, default: "", trim: true },
      locations: { type: String, default: "Blantyre – Machinjiri – Madulira", trim: true },
      address: { type: String, default: "Machinjiri, Blantyre · Malawi", trim: true },
      rentalsTagline: { type: String, default: "Your Event, Our Chairs!", trim: true },
      systemsTagline: { type: String, default: "Powering Digital Transformation", trim: true },
    },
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
