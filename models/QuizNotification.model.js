const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  recipientRole: { type: String, enum: ['admin', 'student'], required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, required: true },
  key: { type: String, required: true, maxlength: 300 },
  quiz: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz' },
  type: { type: String, required: true },
  title: { type: String, required: true, maxlength: 200 },
  body: { type: String, required: true, maxlength: 500 },
  url: { type: String, required: true, maxlength: 300 },
  visibleAt: { type: Date, default: Date.now },
  readAt: Date,
  deliveryStatus: { type: String, enum: ['PENDING', 'SENDING', 'RETRY', 'DONE'], default: 'PENDING' },
  nextAttemptAt: { type: Date, default: Date.now },
  deliveryAttempts: { type: Number, default: 0 },
  emailDeliveredAt: Date,
  pushDeliveredAt: Date
}, { timestamps: true });
schema.index({ recipientRole: 1, recipient: 1, key: 1 }, { unique: true });
schema.index({ recipientRole: 1, recipient: 1, visibleAt: -1 });
schema.index({ deliveryStatus: 1, nextAttemptAt: 1 });
module.exports = mongoose.model('QuizNotification', schema);
