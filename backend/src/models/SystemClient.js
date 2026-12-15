const mongoose = require("mongoose");

// A TranpTech Systems customer (separate from the chair-rental customers):
// someone we design/develop software or digital solutions for.
const systemClientSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    location: { type: String, default: "", trim: true },
    email: { type: String, default: "", trim: true, lowercase: true },
    type: {
      type: String,
      enum: ["INDIVIDUAL", "BUSINESS", "SCHOOL", "CHURCH", "NGO", "OTHER"],
      default: "BUSINESS",
    },
    notes: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["ACTIVE", "ARCHIVED"],
      default: "ACTIVE",
      required: true,
    },
    archivedAt: { type: Date, default: null },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

systemClientSchema.index({ name: 1 });
systemClientSchema.index({ phone: 1 });
systemClientSchema.index({ status: 1 });

module.exports = mongoose.model("SystemClient", systemClientSchema);
