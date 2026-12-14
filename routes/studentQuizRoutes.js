const express = require('express');
const mongoose = require('mongoose');
const Quiz = require('../models/Quiz.model');
const Attempt = require('../models/QuizAttempt.model');
const Event = require('../models/QuizEvent.model');
const {
  requireRole
} = require('../lib/auth');
const {
  id,
  fail,
  audit,
  shuffle,
  effectiveStatus,
  attemptView,
  validateAnswer,
  finalize,
  expire
} = require('../lib/quiz');
const rateLimit = require('../lib/rateLimit');
const { streamImage } = require('../lib/quizImages');
const notifications = require('../lib/quizNotifications');
const Student = require('../models/Student.model');
const Assignment = require('../models/Assignments/Assignment.model');
const router = express.Router();
router.use(requireRole('student'));
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const pageOptions = (query, defaultSize) => {
  const requestedPage = Number(query.page);
  const requestedSize = Number(query.limit);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = Number.isSafeInteger(requestedSize) && requestedSize > 0 ? Math.min(50, requestedSize) : defaultSize;
  return { page, pageSize, skip: (page - 1) * pageSize };
};
async function assigned(quizId, studentId) {
  if (!mongoose.isValidObjectId(quizId)) fail('Invalid quiz ID');
  const quiz = await Quiz.findOne({
    _id: quizId,
    assignedStudents: studentId
  });
  if (!quiz) fail('Quiz not found', 404);
  return quiz;
}
async function own(attemptId, studentId) {
  if (!mongoose.isValidObjectId(attemptId)) fail('Invalid attempt ID');
  const a = await Attempt.findOne({
    _id: attemptId,
    student: studentId
  });
  if (!a) fail('Attempt not found', 404);
  return expire(a);
}
function allowance(quiz, studentId, now = new Date()) {
  return quiz.retakes?.find(r => String(r.student) === String(studentId) && r.availableFrom <= now && r.availableUntil >= now);
}
function statusFor(quiz, studentId, now = new Date()) {
  const base = effectiveStatus(quiz, now);
  if (base !== 'CLOSED') return base;
  if (allowance(quiz, studentId, now)) return 'ACTIVE';
  if (quiz.retakes?.some(r => String(r.student) === String(studentId) && r.availableFrom > now && r.availableUntil > now)) return 'SCHEDULED';
  return base;
}
function summary(quiz, attempts, studentId) {
  const now = new Date();
  const status = statusFor(quiz, studentId, now);
  const retake = quiz.retakes?.find(r => String(r.student) === String(studentId) && r.availableUntil > now);
  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    durationMinutes: quiz.durationMinutes,
    questionCount: quiz.questionCount,
    totalMarks: quiz.totalMarks,
    status,
    availableAt: retake?.availableFrom || quiz.availableAt,
    closesAt: retake?.availableUntil || quiz.closesAt,
    lastStartAt: quiz.lastStartAt,
    strictMode: quiz.strictMode,
    attemptsRemaining: Math.max(0, Math.max(quiz.maxAttempts, retake?.maxAttempts || 0) - attempts.length),
    attempts: attempts.sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt)).map(a => ({
      id: a.id,
      status: a.status,
      gradingStatus: a.gradingStatus,
      resultStatus: a.resultStatus,
      submittedAt: a.submittedAt,
      recoveryStatus: a.recovery?.status || 'NONE'
    }))
  };
}
router.get('/dashboard', wrap(async (req, res) => {
  const student = await Student.findById(req.user.id).select('username displayName email legacyStudentName createdAt active');
  if (!student || !student.active) fail('Student account is inactive', 401);
  const criteria = [{ studentId: student.id }];
  if (student.legacyStudentName) criteria.push({ studentId: null, studentName: student.legacyStudentName });
  const filter = { $or: criteria };
  const { page, pageSize, skip } = pageOptions(req.query, 8);
  const [assignments, assignmentTotal, quizTotal] = await Promise.all([
    Assignment.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean(),
    Assignment.countDocuments(filter),
    Quiz.countDocuments({ assignedStudents: student.id, status: { $ne: 'DRAFT' } })
  ]);
  res.json({
    Error: false,
    profile: { id: student.id, username: student.username, displayName: student.displayName, email: student.email || '', legacyStudentName: student.legacyStudentName || null, createdAt: student.createdAt },
    assignments,
    assignmentTotal,
    quizTotal,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(assignmentTotal / pageSize))
  });
}));
router.patch('/profile', wrap(async (req, res) => {
  const changes = {};
  if (Object.hasOwn(req.body, 'displayName')) {
    const name = String(req.body.displayName || '').trim();
    if (!name || name.length > 100) fail('Display name must contain 1–100 characters');
    changes.displayName = name;
  }
  if (Object.hasOwn(req.body, 'email')) {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) fail('Enter a valid email address');
    changes.email = email || null;
  }
  if (!Object.keys(changes).length) fail('Provide a profile field to update');
  const student = await Student.findOneAndUpdate({ _id: req.user.id, active: true }, { $set: changes }, { new: true, runValidators: true }).select('username displayName email legacyStudentName createdAt');
  if (!student) fail('Student account not found', 404);
  res.json({ Error: false, profile: { id: student.id, username: student.username, displayName: student.displayName, email: student.email || '', legacyStudentName: student.legacyStudentName || null, createdAt: student.createdAt } });
}));
router.get('/quizzes', wrap(async (req, res) => {
  const filter = {
    assignedStudents: req.user.id,
    status: {
      $ne: 'DRAFT'
    }
  };
  const { page, pageSize, skip } = pageOptions(req.query, 9);
  const [quizzes, total] = await Promise.all([
    Quiz.find(filter).select('-questions').sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize),
    Quiz.countDocuments(filter)
  ]);
  const attempts = await Attempt.find({
    student: req.user.id,
    quiz: {
      $in: quizzes.map(q => q.id)
    }
  }).select('quiz status gradingStatus resultStatus submittedAt startedAt recovery');
  res.json({
    Error: false,
    serverTime: new Date(),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    quizzes: quizzes.map(q => summary(q, attempts.filter(a => String(a.quiz) === String(q.id)), req.user.id))
  });
}));
router.get('/quizzes/:quizId', wrap(async (req, res) => {
  const quiz = await assigned(req.params.quizId, req.user.id);
  const attempts = await Attempt.find({
    quiz: quiz.id,
    student: req.user.id
  }).select('quiz status gradingStatus resultStatus submittedAt startedAt recovery');
  res.json({
    Error: false,
    serverTime: new Date(),
    quiz: {
      ...summary(quiz, attempts, req.user.id),
      instructions: quiz.instructions,
      questionTypes: [...new Set(quiz.questions.map(q => q.type))],
      maxAttempts: quiz.maxAttempts
    }
  });
}));
router.post('/quizzes/:quizId/start', wrap(async (req, res) => {
  const quiz = await assigned(req.params.quizId, req.user.id);
  const now = new Date();
  const startKey = String(req.body.startKey || '');
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(startKey)) fail('Valid start key required');
  let attempt = await Attempt.findOne({
    student: req.user.id,
    startKey
  });
  if (attempt) {
    if (attempt.strictMode && attempt.activatedAt) fail('This strict attempt has already started; use submission recovery', 409);
    return res.json({
      Error: false,
      attempt: attemptView(attempt)
    });
  }
  const retake = allowance(quiz, req.user.id, now);
  const base = effectiveStatus(quiz, now);
  const regular = base === 'ACTIVE';
  if (base !== 'ACTIVE' && base !== 'CLOSED') fail('Quiz is unavailable', 409);
  if (!regular && !retake || regular && quiz.lastStartAt && quiz.lastStartAt < now && !retake) fail('Quiz is unavailable', 409);
  if (quiz.strictMode && req.body.fullscreen !== true) fail('Fullscreen confirmation required');
  const all = await Attempt.find({
    quiz: quiz.id,
    student: req.user.id
  }).select('status attemptNumber');
  if (all.some(a => a.status === 'IN_PROGRESS')) fail('An attempt is already in progress', 409);
  if (all.length >= Math.max(quiz.maxAttempts, retake?.maxAttempts || 0)) fail('No attempts remaining', 409);
  const questions = quiz.questions.map(q => q.toObject());
  const questionOrder = (quiz.randomizeQuestions ? shuffle(questions) : questions).map(q => q.id);
  const optionOrder = Object.fromEntries(questions.filter(q => q.type === 'MCQ').map(q => [q.id, (quiz.randomizeOptions ? shuffle(q.options) : q.options).map(o => o.id)]));
  const deadline = new Date(Math.min(now.getTime() + (quiz.durationMinutes + (retake?.additionalMinutes || 0)) * 60000, regular ? quiz.closesAt?.getTime() || Infinity : retake.availableUntil.getTime()));
  try {
    attempt = await Attempt.create({
      quiz: quiz.id,
      student: req.user.id,
      attemptNumber: all.length + 1,
      startKey,
      sessionId: id(),
      version: quiz.version,
      title: quiz.title,
      questions,
      questionOrder,
      optionOrder,
      durationMinutes: quiz.durationMinutes,
      strictMode: quiz.strictMode,
      startedAt: now,
      effectiveDeadlineAt: deadline,
      lastHeartbeatAt: now
    });
  } catch (error) {
    if (error.code === 11000) {
      attempt = await Attempt.findOne({
        student: req.user.id,
        startKey
      });
      if (attempt) return res.json({
        Error: false,
        attempt: attemptView(attempt)
      });
    }
    throw error;
  }
  await audit(quiz.id, attempt.id, req.user.id, 'student', 'EXAM_STARTED');
  res.status(201).json({
    Error: false,
    attempt: attemptView(attempt)
  });
}));
router.get('/quiz-attempts/:attemptId', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  res.json({
    Error: false,
    attempt: attemptView(attempt)
  });
}));
router.get('/quiz-attempts/:attemptId/images/:imageId', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  if (!attempt.questions.some(q => String(q.imageId) === req.params.imageId)) fail('Image not found', 404);
  await streamImage(res, req.params.imageId);
}));
router.patch('/quiz-attempts/:attemptId/answers', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  const {
    sessionId,
    revision,
    changes
  } = req.body;
  if (attempt.status !== 'IN_PROGRESS' || attempt.effectiveDeadlineAt <= new Date()) fail('Attempt is closed', 409);
  if (sessionId !== attempt.sessionId) fail('Invalid session', 403);
  if (!Number.isInteger(revision) || revision <= attempt.revision) fail('Stale answer revision', 409);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).length > 200) fail('Invalid answer changes');
  const validated = Object.entries(changes).map(([qid, value]) => [qid, validateAnswer(attempt, qid, value)]);
  const newAnswers = Object.fromEntries(attempt.answers);
  for (const [qid, value] of validated) newAnswers[qid] = {
    ...(newAnswers[qid] || {}),
    value
  };
  const saved = await Attempt.findOneAndUpdate({
    _id: attempt.id,
    status: 'IN_PROGRESS',
    revision: {
      $lt: revision
    },
    effectiveDeadlineAt: {
      $gt: new Date()
    }
  }, {
    $set: {
      answers: newAnswers,
      revision,
      answeredCount: Object.values(newAnswers).filter(answer => answer?.value).length,
      lastSyncAt: new Date()
    }
  }, {
    new: true
  });
  if (!saved) fail('Attempt changed or deadline passed', 409);
  await audit(attempt.quiz, attempt.id, req.user.id, 'student', 'ANSWERS_SAVED', {
    questionIds: validated.map(([qid]) => qid)
  });
  res.json({
    Error: false,
    revision: saved.revision,
    serverTime: new Date()
  });
}));
router.post('/quiz-attempts/:attemptId/heartbeat', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  if (attempt.status === 'IN_PROGRESS') {
    if (req.body.sessionId !== attempt.sessionId) fail('Invalid session', 403);
    await Attempt.updateOne({
      _id: attempt.id,
      status: 'IN_PROGRESS'
    }, {
      $set: {
        lastHeartbeatAt: new Date(),
        activatedAt: attempt.activatedAt || new Date()
      }
    });
  }
  res.json({
    Error: false,
    status: attempt.status,
    serverTime: new Date(),
    effectiveDeadlineAt: attempt.effectiveDeadlineAt
  });
}));
router.post('/quiz-attempts/:attemptId/events', rateLimit(60, 60 * 1000), wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  if (req.body.sessionId !== attempt.sessionId) fail('Invalid session', 403);
  const type = String(req.body.type || '');
  if (!['QUESTION_VIEWED', 'QUESTION_FLAGGED', 'QUESTION_UNFLAGGED', 'PAGE_HIDDEN', 'FULLSCREEN_EXIT', 'CONNECTIVITY_LOST', 'CONNECTIVITY_RESTORED', 'SUBMISSION_FAILED'].includes(type)) fail('Invalid event');
  const questionId = req.body.questionId ? String(req.body.questionId) : null;
  if (questionId && !attempt.questions.some(q => q.id === questionId)) fail('Invalid question');
  await audit(attempt.quiz, attempt.id, req.user.id, 'student', type, questionId ? {
    questionId
  } : {}, 'client');
  if (['PAGE_HIDDEN', 'FULLSCREEN_EXIT', 'CONNECTIVITY_LOST'].includes(type)) {
    const quiz = await Quiz.findById(attempt.quiz).select('title');
    if (quiz) await notifications.admins(quiz.id, `incident:${attempt.id}:${type}`, 'INTEGRITY_INCIDENT', `Exam incident: ${quiz.title}`, `A student's browser reported ${type.replaceAll('_', ' ').toLowerCase()}.`);
  }
  res.json({
    Error: false
  });
}));
router.post('/quiz-attempts/:attemptId/submit', wrap(async (req, res) => {
  let attempt = await own(req.params.attemptId, req.user.id);
  if (attempt.status === 'SUBMITTED') return res.json({
    Error: false,
    receipt: {
      attemptId: attempt.id,
      submittedAt: attempt.submittedAt,
      reason: attempt.submissionReason
    }
  });
  if (req.body.sessionId !== attempt.sessionId) fail('Invalid session', 403);
  const submissionId = String(req.body.submissionId || '');
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(submissionId)) fail('Valid submission ID required');
  const allowed = ['MANUAL_SUBMISSION', 'TIME_EXPIRED', 'FULLSCREEN_EXIT', 'PAGE_HIDDEN', 'NAVIGATION_AWAY', 'PAGE_RELOAD_DETECTED', 'CONCURRENT_SESSION', 'UNKNOWN_INTERRUPTION'];
  const reason = allowed.includes(req.body.reason) ? req.body.reason : 'UNKNOWN_INTERRUPTION';
  if (attempt.effectiveDeadlineAt <= new Date()) attempt = await finalize(attempt, 'SERVER_DEADLINE_ENFORCED', submissionId);else attempt = await finalize(attempt, reason, submissionId, 'client');
  res.json({
    Error: false,
    receipt: {
      attemptId: attempt.id,
      submittedAt: attempt.submittedAt,
      reason: attempt.submissionReason
    }
  });
}));
router.get('/quiz-attempts/:attemptId/submission-status', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  res.json({
    Error: false,
    status: attempt.status,
    receipt: attempt.status === 'SUBMITTED' ? {
      attemptId: attempt.id,
      submittedAt: attempt.submittedAt,
      reason: attempt.submissionReason
    } : null,
    recoveryStatus: attempt.recovery?.status || 'NONE',
    answers: Object.fromEntries([...attempt.answers].map(([qid, answer]) => [qid, answer?.value ?? null]))
  });
}));
router.post('/quiz-attempts/:attemptId/recover-submission', wrap(async (req, res) => {
  const attempt = await own(req.params.attemptId, req.user.id);
  if (req.body.sessionId !== attempt.sessionId) fail('Invalid session', 403);
  if (attempt.resultStatus === 'RELEASED') fail('Result is already released', 409);
  if (attempt.status === 'IN_PROGRESS' && attempt.effectiveDeadlineAt > new Date()) fail('Submit the active attempt normally', 409);
  const answers = req.body.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers) || JSON.stringify(answers).length > 100000) fail('Invalid recovery payload');
  for (const [qid, value] of Object.entries(answers)) validateAnswer(attempt, qid, value);
  attempt.recovery = {
    status: 'UNDER_REVIEW',
    answers,
    receivedAt: new Date(),
    submissionId: String(req.body.submissionId || '')
  };
  await attempt.save();
  await audit(attempt.quiz, attempt.id, req.user.id, 'student', 'RECOVERY_CANDIDATE_RECEIVED', {
    questionCount: Object.keys(answers).length
  });
  const quiz = await Quiz.findById(attempt.quiz).select('title');
  if (quiz) await notifications.admins(quiz.id, `recovery:${attempt.id}`, 'RECOVERY_REVIEW', `Recovery review: ${quiz.title}`, 'A student submitted a recovered answer snapshot for review.');
  res.status(202).json({
    Error: false,
    recoveryStatus: 'UNDER_REVIEW'
  });
}));
router.get('/quiz-attempts/:attemptId/result', wrap(async (req, res) => {
  const a = await own(req.params.attemptId, req.user.id);
  if (a.resultStatus !== 'RELEASED') fail('Result has not been released', 403);
  const quiz = await assigned(a.quiz, req.user.id);
  const total = a.questions.reduce((n, q) => n + q.marks, 0);
  const objective = a.questions.filter(q => q.type === 'MCQ');
  const written = a.questions.filter(q => q.type === 'WRITTEN');
  const objectiveScore = objective.reduce((n, q) => n + (a.answers.get(q.id)?.awardedMarks || 0), 0);
  const writtenScore = written.reduce((n, q) => n + (a.answers.get(q.id)?.awardedMarks || 0), 0);
  const correct = objective.filter(q => a.answers.get(q.id)?.value === q.correctOptionId).length;
  const incorrect = objective.filter(q => a.answers.get(q.id)?.value && a.answers.get(q.id)?.value !== q.correctOptionId).length;
  const unanswered = a.questions.filter(q => !a.answers.get(q.id)?.value).length;
  const openRetake = quiz.retakes?.some(r => r.availableUntil >= new Date());
  const reviewAvailable = ['CLOSED', 'ARCHIVED'].includes(effectiveStatus(quiz)) && !openRetake && !(await Attempt.exists({
    quiz: quiz.id,
    status: 'IN_PROGRESS'
  }));
  res.json({
    Error: false,
    result: {
      title: a.title,
      score: a.score,
      total,
      percentage: a.percentage,
      passingPercentage: quiz.passingPercentage,
      passed: quiz.passingPercentage == null ? null : a.percentage >= quiz.passingPercentage,
      objectiveScore,
      writtenScore,
      correct,
      incorrect,
      unanswered,
      timeSpentSeconds: Math.max(0, Math.round((a.submittedAt - a.startedAt) / 1000)),
      submittedAt: a.submittedAt,
      startedAt: a.startedAt,
      gradingStatus: a.gradingStatus,
      reviewAvailable
    }
  });
}));
router.get('/quiz-attempts/:attemptId/review', wrap(async (req, res) => {
  const a = await own(req.params.attemptId, req.user.id);
  const quiz = await assigned(a.quiz, req.user.id);
  if (a.resultStatus !== 'RELEASED' || !['CLOSED', 'ARCHIVED'].includes(effectiveStatus(quiz)) || quiz.retakes?.some(r => r.availableUntil >= new Date()) || (await Attempt.exists({
    quiz: quiz.id,
    status: 'IN_PROGRESS'
  }))) fail('Answer review is unavailable', 403);
  res.json({
    Error: false,
    questions: a.questionOrder.map(qid => {
      const q = a.questions.find(item => item.id === qid);
      return {
        id: q.id,
        type: q.type,
        text: q.text,
        marks: q.marks,
        options: q.type === 'MCQ' ? a.optionOrder.get(q.id).map(oid => q.options.find(o => o.id === oid)) : undefined,
        correctOptionId: q.type === 'MCQ' ? q.correctOptionId : undefined,
        expectedAnswer: q.type === 'WRITTEN' ? q.expectedAnswer : undefined,
        explanation: q.explanation,
        answer: a.answers.get(q.id) || null
      };
    })
  });
}));
module.exports = router;
