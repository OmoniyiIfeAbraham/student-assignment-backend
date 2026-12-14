const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  recipientRole: { type: String, enum: ['admin', 'student'], required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, required: true },
  endpoint: { type: String, required: true, maxlength: 2048, unique: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
  lastDeliveredNotification: { type: mongoose.Schema.Types.ObjectId }
}, { timestamps: true });
schema.index({ recipientRole: 1, recipient: 1 });
module.exports = mongoose.model('QuizPushSubscription', schema);
