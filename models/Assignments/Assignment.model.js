const mongoose = require("mongoose");

const AssignmentSchema = new mongoose.Schema(
  {
    studentName: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 100,
    },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", index: true },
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

AssignmentSchema.pre("validate", function(next) {
  if (!this.studentId && !this.studentName) return next(new Error("Assign this work to a student"));
  next();
});

module.exports = mongoose.model("Assignment", AssignmentSchema);
