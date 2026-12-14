const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9._-]{3,40}$/ },
  displayName: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, trim: true, lowercase: true, maxlength: 254 },
  legacyStudentName: { type: String, enum: ['harold', 'hera'], lowercase: true, trim: true },
  emailNotifications: { type: Boolean, default: true },
  password: { type: String, required: true, select: false },
  active: { type: Boolean, default: true },
}, { timestamps: true });
module.exports = mongoose.model('Student', schema);
