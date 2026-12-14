const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', required: true }, attempt: { type: mongoose.Schema.Types.ObjectId, ref: 'QuizAttempt' },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' }, actor: { type: String, enum: ['admin', 'student', 'server'], required: true },
  type: { type: String, required: true, maxlength: 80 }, source: { type: String, enum: ['verified', 'client'], default: 'verified' },
  details: { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true });
schema.index({ attempt: 1, createdAt: -1 });
module.exports = mongoose.model('QuizEvent', schema);
