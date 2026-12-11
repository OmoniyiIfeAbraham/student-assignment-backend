const express = require("express");
const fileUpload = require("express-fileupload");
const AssignmentModel = require("../../../models/Assignments/Assignment.model");
const { imagesFromRequest, saveImage, removeImages, MAX_IMAGE_SIZE } = require("../../Assignments/imageStorage");
const router = express.Router();

router.use(fileUpload({ limits: { fileSize: MAX_IMAGE_SIZE }, abortOnLimit: true }));

function fields(body) {
  const result = {};
  for (const key of ["studentName", "title", "content", "dueDate"]) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      result[key] = key === "title" ? body[key]?.trim() : key === "dueDate" ? body[key] || null : body[key];
    }
  }
  return result;
}

router.post("/", async (req, res) => {
  const uploaded = [];
  try {
    const images = imagesFromRequest(req);
    const assignment = new AssignmentModel(fields(req.body));
    await assignment.validate();
    for (const image of images) uploaded.push(await saveImage(image));
    assignment.attachments = uploaded;
    await assignment.save();
    res.status(201).json({ assignment, Error: false });
  } catch (err) {
    await removeImages(uploaded);
    res.status(400).json({ Error: err.message });
  }
});

router.get("/", async (req, res) => {
  try {
    const assignments = await AssignmentModel.find().sort({ createdAt: -1 });
    res.json({ assignments, Error: false });
  } catch (err) {
    res.status(500).json({ Error: err.message });
  }
});

router.put("/:id", async (req, res) => {
  const uploaded = [];
  try {
    const assignment = await AssignmentModel.findById(req.params.id);
    if (!assignment) return res.status(404).json({ Error: "Assignment not found" });
    const images = imagesFromRequest(req);
    const existing = assignment.attachments || [];
    const keptIds = req.body.attachmentIds === undefined
      ? existing.map((image) => image.fileId)
      : JSON.parse(req.body.attachmentIds);
    if (!Array.isArray(keptIds) || keptIds.some((id) => !existing.some((image) => image.fileId === id))) {
      return res.status(400).json({ Error: "Invalid attachment selection" });
    }
    if (keptIds.length + images.length > 5) {
      return res.status(400).json({ Error: "An assignment can have up to 5 images." });
    }
    const kept = existing.filter((image) => keptIds.includes(image.fileId));
    const removed = existing.filter((image) => !keptIds.includes(image.fileId));
    assignment.set(fields(req.body));
    await assignment.validate();
    for (const image of images) uploaded.push(await saveImage(image));
    assignment.attachments = [...kept, ...uploaded];
    await assignment.save();
    await removeImages(removed);
    res.json({ assignment, Error: false });
  } catch (err) {
    await removeImages(uploaded);
    res.status(400).json({ Error: err.message });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const assignment = await AssignmentModel.findByIdAndDelete(req.params.id);
    if (!assignment) return res.status(404).json({ Error: "Assignment not found" });
    await removeImages(assignment.attachments || []);
    res.json({ message: "Assignment deleted", Error: false });
  } catch (err) {
    res.status(500).json({ Error: err.message });
  }
});

module.exports = router;
