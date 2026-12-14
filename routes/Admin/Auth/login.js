const express = require("express");
const AdminModel = require("../../../models/Admin/Admin.model");
const bcrypt = require("bcryptjs");
const { sign } = require("../../../lib/auth");
const rateLimit = require('../../../lib/rateLimit');
const router = express.Router();

router.post("/", rateLimit(100, 15 * 60 * 1000), rateLimit(10, 15 * 60 * 1000, true), async (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const admin = await AdminModel.findOne({ username });

    if (!admin) {
      return res.status(401).json({ Error: "Invalid credentials" });
    }

    const isValid = await bcrypt.compare(password, admin.password);
    if (!isValid) {
      return res.status(401).json({ Error: "Invalid credentials" });
    }

    res.json({
      message: "Login successful",
      token: sign({ role: 'admin', id: String(admin.id) }),
      Error: false,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
