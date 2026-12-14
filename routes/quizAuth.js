const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Student = require('../models/Student.model');
const {
  sign,
  requireRole
} = require('../lib/auth');
const rateLimit = require('../lib/rateLimit');
const Quiz = require('../models/Quiz.model');
const Attempt = require('../models/QuizAttempt.model');
const Assignment = require('../models/Assignments/Assignment.model');
const router = express.Router();
router.post('/student/login', rateLimit(100, 15 * 60 * 1000), rateLimit(10, 15 * 60 * 1000, true), async (req, res, next) => {
  try {
    const student = await Student.findOne({
      username: String(req.body.username || '').toLowerCase(),
      active: true
    }).select('+password');
    if (!student || !(await bcrypt.compare(String(req.body.password || ''), student.password))) return res.status(401).json({
      Error: 'Invalid credentials'
    });
    res.json({
      Error: false,
      token: sign({
        role: 'student',
        id: String(student.id)
      }),
      student: {
        id: student.id,
        displayName: student.displayName
      }
    });
  } catch (error) {
    next(error);
  }
});
router.get('/admin/students', requireRole('admin'), async (req, res, next) => {
  try {
    const filter = req.query.all === 'true' ? {} : { active: true };
    res.json({
      Error: false,
      students: await Student.find({
        ...filter
      }).select('username displayName email legacyStudentName active createdAt').sort({ displayName: 1 }).lean()
    });
  } catch (error) {
    next(error);
  }
});
router.get('/admin/students/:studentId', requireRole('admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.studentId)) return res.status(400).json({ Error: 'Invalid student ID' });
    const student = await Student.findById(req.params.studentId).select('username displayName email legacyStudentName active createdAt updatedAt').lean();
    if (!student) return res.status(404).json({ Error: 'Student not found' });
    const [quizzes, attempts, assignmentCount] = await Promise.all([
      Quiz.find({ assignedStudents: student._id }).select('title status durationMinutes questionCount createdAt').sort({ createdAt: -1 }).lean(),
      Attempt.find({ student: student._id }).select('quiz attemptNumber status gradingStatus resultStatus score percentage startedAt submittedAt submissionReason').populate('quiz', 'title').sort({ startedAt: -1 }).limit(100).lean(),
      Assignment.countDocuments({ $or: [{ studentId: student._id }, ...(student.legacyStudentName ? [{ studentId: null, studentName: student.legacyStudentName }] : [])] })
    ]);
    res.json({ Error: false, student, assignmentCount, quizzes, attempts });
  } catch (error) { next(error); }
});
router.post('/admin/students', requireRole('admin'), async (req, res, next) => {
  try {
    const {
      username,
      displayName,
      password, email, legacyStudentName
    } = req.body;
    if (typeof password !== 'string' || password.length < 3) return res.status(400).json({
      Error: 'Password must have at least 3 characters'
    });
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) return res.status(400).json({ Error: 'Invalid email address' });
    const legacy = legacyStudentName ? String(legacyStudentName).toLowerCase() : undefined;
    if (legacy && !['harold', 'hera'].includes(legacy)) return res.status(400).json({ Error: 'Invalid legacy assignment link' });
    if (legacy && await Student.exists({ legacyStudentName: legacy, active: true })) return res.status(409).json({ Error: `An active student is already linked to ${legacy}'s existing assignments` });
    const student = await Student.create({
      username,
      displayName,
      email,
      legacyStudentName: legacy,
      password: await bcrypt.hash(password, 12)
    });
    res.status(201).json({
      Error: false,
      student: {
        id: student.id,
        username: student.username,
        displayName: student.displayName,
        email: student.email || '',
        legacyStudentName: student.legacyStudentName || null,
        active: student.active,
        createdAt: student.createdAt
      }
    });
  } catch (error) {
    next(error);
  }
});
module.exports = router;
