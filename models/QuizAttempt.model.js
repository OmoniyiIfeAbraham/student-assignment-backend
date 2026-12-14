const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', required: true }, student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  attemptNumber: { type: Number, required: true }, startKey: { type: String, required: true }, sessionId: { type: String, required: true },
  version: Number, title: String, questions: { type: [mongoose.Schema.Types.Mixed], required: true },
  questionOrder: [String], optionOrder: { type: Map, of: [String] }, durationMinutes: Number, strictMode: Boolean,
  startedAt: { type: Date, required: true }, effectiveDeadlineAt: { type: Date, required: true }, submittedAt: Date,
  status: { type: String, enum: ['IN_PROGRESS', 'TERMINATION_PENDING', 'SUBMITTED', 'VOIDED'], default: 'IN_PROGRESS' },
  answers: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} }, revision: { type: Number, default: 0 },
  answeredCount: { type: Number, default: 0 },
  lastHeartbeatAt: Date, lastSyncAt: Date, submissionId: String, submissionReason: String,
  activatedAt: Date,
  gradingStatus: { type: String, enum: ['PENDING', 'PARTIALLY_GRADED', 'GRADED'], default: 'PENDING' },
  resultStatus: { type: String, enum: ['UNRELEASED', 'RELEASED'], default: 'UNRELEASED' },
  releasedAt: Date, score: Number, percentage: Number, feedback: String,
  recovery: { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true });
schema.index({ quiz: 1, student: 1, attemptNumber: 1 }, { unique: true });
schema.index({ student: 1, startKey: 1 }, { unique: true });
schema.index({ quiz: 1, status: 1 });
schema.index({ status: 1, effectiveDeadlineAt: 1 });
schema.index({ quiz: 1, student: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'IN_PROGRESS' } });
module.exports = mongoose.model('QuizAttempt', schema);
