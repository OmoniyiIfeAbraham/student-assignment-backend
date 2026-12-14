const mongoose = require("mongoose");

const AdminSchema = new mongoose.Schema({
  username: String,
  password: String,
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    emailNotifications: { type: Boolean, default: true },
});

module.exports = mongoose.model("Admin", AdminSchema);
