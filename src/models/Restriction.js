const mongoose = require("mongoose");

const restrictionSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true, maxlength: 64 },
    reason: { type: String, required: true, maxlength: 240 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Restriction", restrictionSchema);
