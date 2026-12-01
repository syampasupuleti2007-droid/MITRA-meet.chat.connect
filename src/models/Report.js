const mongoose = require("mongoose");

const reportSchema = new mongoose.Schema(
  {
    reporterId: { type: String, required: true, maxlength: 64 },
    reporterNickname: { type: String, required: true, maxlength: 20 },
    targetId: { type: String, required: true, maxlength: 64 },
    targetNickname: { type: String, required: true, maxlength: 20 },
    reason: {
      type: String,
      required: true,
      enum: ["harassment", "sexual-content", "spam", "other"]
    },
    message: { type: String, default: "", maxlength: 1000 },
    status: {
      type: String,
      enum: ["pending", "dismissed", "confirmed", "restricted"],
      default: "pending"
    },
    reviewedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ createdAt: 1 }, { expireAfterSeconds: 15_552_000 });

module.exports = mongoose.model("Report", reportSchema);
