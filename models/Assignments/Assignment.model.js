const mongoose = require("mongoose");

const AssignmentSchema = new mongoose.Schema(
  {
    studentName: {
      type: String,
      required: true,
      enum: ["harold", "hera"],
    },
    title: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    dueDate: Date,
    attachments: [{
      fileId: { type: String, required: true },
      filename: { type: String, required: true },
      contentType: { type: String, required: true },
      size: { type: Number, required: true },
    }],
  },
  { timestamps: true }
);

module.exports = mongoose.model("Assignment", AssignmentSchema);
