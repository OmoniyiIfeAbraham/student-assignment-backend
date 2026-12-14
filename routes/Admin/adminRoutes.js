const express = require("express");
const router = express.Router();
const { requireRole } = require('../../lib/auth');

router.use("/auth", require("./Auth/authRoutes"));
router.use("/assignments", requireRole('admin'), require("./Assignments/adminAssignmentRoutes"));

module.exports = router;
