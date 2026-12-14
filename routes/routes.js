const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const { bucket } = require("./Assignments/imageStorage");

router.get("/attachments/:id", (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ Error: "Invalid image ID" });
  }
  const id = new mongoose.Types.ObjectId(req.params.id);
  bucket().find({ _id: id }).toArray().then(([file]) => {
    if (!file) return res.status(404).json({ Error: "Image not found" });
    res.set("Content-Type", file.metadata?.contentType || file.contentType || "application/octet-stream");
    res.set("Cache-Control", "public, max-age=86400");
    res.set("X-Content-Type-Options", "nosniff");
    bucket().openDownloadStream(id).on("error", () => {
      if (!res.headersSent) res.status(404).json({ Error: "Image not found" });
      else res.destroy();
    }).pipe(res);
  }).catch(() => res.status(500).json({ Error: "Unable to load image" }));
});

router.use("/assignments", require("./Assignments/assignmentRoutes"));
router.use("/admin", require("./Admin/adminRoutes"));
router.use('/auth', require('../routes/quizAuth'));
router.use('/admin/quizzes', require('../routes/adminQuizRoutes'));
router.use('/student', require('../routes/studentQuizRoutes'));
router.use('/admin/notifications', require('../routes/quizNotificationRoutes')('admin'));
router.use('/student/notifications', require('../routes/quizNotificationRoutes')('student'));

module.exports = router;
