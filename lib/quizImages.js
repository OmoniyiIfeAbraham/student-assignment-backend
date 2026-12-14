const mongoose = require('mongoose');
const Quiz = require('../models/Quiz.model');
const Attempt = require('../models/QuizAttempt.model');
const { bucket, removeImages } = require('../routes/Assignments/imageStorage');

async function streamImage(res, imageId) {
  if (!mongoose.isValidObjectId(imageId)) return res.status(400).json({ Error: 'Invalid image ID' });
  const objectId = new mongoose.Types.ObjectId(imageId);
  const [file] = await bucket('quizImages').find({ _id: objectId }).toArray();
  if (!file) return res.status(404).json({ Error: 'Image not found' });
  const contentType = file.metadata?.contentType || file.contentType;
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType)) return res.status(415).json({ Error: 'Unsupported image' });
  res.set({ 'Content-Type': contentType, 'Content-Length': String(file.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  bucket('quizImages').openDownloadStream(objectId).on('error', () => res.destroy()).pipe(res);
}

async function removeUnusedImage(imageId) {
  if (!imageId) return;
  const id = new mongoose.Types.ObjectId(imageId);
  const [quizzes, attempts] = await Promise.all([
    Quiz.countDocuments({ 'questions.imageId': id }),
    Attempt.countDocuments({ 'questions.imageId': id })
  ]);
  if (!quizzes && !attempts) await removeImages([{ fileId: String(id) }], 'quizImages');
}

module.exports = { streamImage, removeUnusedImage };
