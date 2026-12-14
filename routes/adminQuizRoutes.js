const express = require('express');
const mongoose = require('mongoose');
const Quiz = require('../models/Quiz.model');
const Attempt = require('../models/QuizAttempt.model');
const Student = require('../models/Student.model');
const Event = require('../models/QuizEvent.model');
const fileUpload = require('express-fileupload');
const { imagesFromRequest, saveImage, removeImages, MAX_IMAGE_SIZE } = require('./Assignments/imageStorage');
const { streamImage, removeUnusedImage } = require('../lib/quizImages');
const notifications = require('../lib/quizNotifications');
const { calculateAnalytics } = require('../lib/quizAnalytics');
const {
  requireRole
} = require('../lib/auth');
const {
  id,
  fail,
  audit,
  effectiveStatus,
  validateQuiz,
  grade,
  finalize,
  expire
} = require('../lib/quiz');
const router = express.Router();
router.use(requireRole('admin'));
const fields = ['title', 'description', 'subject', 'instructions', 'durationMinutes', 'passingPercentage', 'maxAttempts', 'reminderMinutes', 'tags', 'assignedStudents', 'questions', 'randomizeQuestions', 'randomizeOptions', 'strictMode', 'availableAt', 'lastStartAt', 'closesAt'];
const pick = body => Object.fromEntries(fields.filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));
const safeQuestions = (incoming, existing = []) => Array.isArray(incoming) ? incoming.map(q => {
  const previous = existing.find(item => item.id === q.id);
  return { ...q, imageId: previous?.imageId || undefined };
}) : incoming;
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const getQuiz = async id => {
  if (!mongoose.isValidObjectId(id)) fail('Invalid quiz ID');
  const quiz = await Quiz.findById(id);
  if (!quiz) fail('Quiz not found', 404);
  return quiz;
};
const getAttempt = async id => {
  if (!mongoose.isValidObjectId(id)) fail('Invalid attempt ID');
  const attempt = await Attempt.findById(id);
  if (!attempt) fail('Attempt not found', 404);
  return expire(attempt);
};
const validateAssignments = async quiz => {
  const ids = quiz.assignedStudents.map(String);
  if (new Set(ids).size !== ids.length || (await Student.countDocuments({
    _id: {
      $in: ids
    },
    active: true
  })) !== ids.length) fail('Assign active students only');
};
router.get('/summary', wrap(async (req, res) => {
  const [statuses, grading, releasing] = await Promise.all([Quiz.aggregate([{
    $group: {
      _id: '$status',
      count: {
        $sum: 1
      }
    }
  }]), Attempt.countDocuments({
    status: 'SUBMITTED',
    gradingStatus: {
      $in: ['PENDING', 'PARTIALLY_GRADED']
    }
  }), Attempt.countDocuments({
    status: 'SUBMITTED',
    gradingStatus: 'GRADED',
    resultStatus: 'UNRELEASED'
  })]);
  const counts = Object.fromEntries(statuses.map(s => [s._id, s.count]));
  res.json({
    Error: false,
    summary: {
      total: statuses.reduce((n, s) => n + s.count, 0),
      draft: counts.DRAFT || 0,
      scheduled: counts.SCHEDULED || 0,
      active: counts.ACTIVE || 0,
      completed: (counts.CLOSED || 0) + (counts.ARCHIVED || 0),
      grading,
      releasing
    }
  });
}));
router.get('/', wrap(async (req, res) => {
  const page = Math.max(1, Math.min(100000, Number(req.query.page) || 1));
  const limit = 20;
  const query = {};
  if (req.query.status) query.status = req.query.status;
  if (req.query.search) query.title = {
    $regex: String(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    $options: 'i'
  };
  if (req.query.student && mongoose.isValidObjectId(req.query.student)) query.assignedStudents = req.query.student;
  for (const [field, from, to] of [['createdAt', 'createdFrom', 'createdTo'], ['availableAt', 'scheduledFrom', 'scheduledTo']]) {
    const lower = req.query[from] && new Date(req.query[from]);
    const upper = req.query[to] && new Date(req.query[to]);
    if (lower && Number.isFinite(lower.getTime()) || upper && Number.isFinite(upper.getTime())) query[field] = {
      ...(lower && Number.isFinite(lower.getTime()) ? {
        $gte: lower
      } : {}),
      ...(upper && Number.isFinite(upper.getTime()) ? {
        $lte: upper
      } : {})
    };
  }
  const [items, total] = await Promise.all([Quiz.find(query).select('-questions').sort({
    createdAt: -1
  }).skip((page - 1) * limit).limit(limit).lean(), Quiz.countDocuments(query)]);
  res.json({
    Error: false,
    quizzes: items.map(q => ({
      ...q,
      status: effectiveStatus(q)
    })),
    total,
    page
  });
}));
router.post('/', wrap(async (req, res) => {
  const data = pick(req.body);
  if (data.questions) data.questions = safeQuestions(data.questions);
  validateQuiz(data, false);
  const quiz = await Quiz.create(data);
  await audit(quiz.id, null, null, 'admin', 'QUIZ_CREATED');
  res.status(201).json({
    Error: false,
    quiz
  });
}));
router.get('/:quizId', wrap(async (req, res) => res.json({
  Error: false,
  quiz: await getQuiz(req.params.quizId)
})));
router.patch('/:quizId', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'DRAFT') fail('Duplicate this quiz to change published content', 409);
  const before = quiz.questions.map(q => q.imageId).filter(Boolean).map(String);
  const data = pick(req.body);
  if (data.questions) data.questions = safeQuestions(data.questions, quiz.questions);
  quiz.set(data);
  validateQuiz(quiz, false);
  await quiz.save();
  for (const imageId of before) if (!quiz.questions.some(q => String(q.imageId) === imageId)) await removeUnusedImage(imageId);
  await audit(quiz.id, null, null, 'admin', 'QUIZ_EDITED');
  res.json({
    Error: false,
    quiz
  });
}));
router.delete('/:quizId', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'DRAFT' || (await Attempt.exists({
    quiz: quiz.id
  }))) fail('Only unused drafts can be deleted', 409);
  const imageIds = quiz.questions.map(q => q.imageId).filter(Boolean).map(String);
  await quiz.deleteOne();
  for (const imageId of imageIds) await removeUnusedImage(imageId);
  res.json({
    Error: false
  });
}));
router.get('/images/:imageId', wrap(async (req, res) => streamImage(res, req.params.imageId)));
router.post('/:quizId/questions/:questionId/image', fileUpload({ limits: { fileSize: MAX_IMAGE_SIZE }, abortOnLimit: true }), wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'DRAFT') fail('Published question images are locked', 409);
  const question = quiz.questions.find(q => q.id === req.params.questionId);
  if (!question) fail('Question not found', 404);
  let images;
  try { images = imagesFromRequest(req); } catch (error) { fail(error.message); }
  if (images.length !== 1) fail('Choose one image');
  const alt = String(req.body.alt || '').trim();
  if (!alt || alt.length > 300) fail('Image alternative text is required (up to 300 characters)');
  const saved = await saveImage(images[0], 'quizImages');
  const prior = question.imageId;
  try {
    question.imageId = new mongoose.Types.ObjectId(saved.fileId);
    question.imageAlt = alt;
    await quiz.save();
  } catch (error) {
    await removeImages([saved], 'quizImages');
    throw error;
  }
  if (prior) await removeUnusedImage(prior);
  res.status(201).json({ Error: false, imageId: saved.fileId, imageAlt: alt });
}));
router.delete('/:quizId/questions/:questionId/image', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'DRAFT') fail('Published question images are locked', 409);
  const question = quiz.questions.find(q => q.id === req.params.questionId);
  if (!question) fail('Question not found', 404);
  const prior = question.imageId;
  question.imageId = undefined;
  question.imageAlt = undefined;
  await quiz.save();
  if (prior) await removeUnusedImage(prior);
  res.json({ Error: false });
}));
router.post('/:quizId/duplicate', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const data = pick(quiz.toObject());
  data.title = `${quiz.title} (copy)`;
  const copy = await Quiz.create(data);
  await audit(copy.id, null, null, 'admin', 'QUIZ_DUPLICATED', {
    source: quiz.id
  });
  res.status(201).json({
    Error: false,
    quiz: copy
  });
}));
router.post('/:quizId/publish', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'DRAFT') fail('Only drafts can be published', 409);
  const mode = req.body.mode;
  if (mode === 'scheduled') {
    if (!quiz.availableAt || quiz.availableAt <= new Date()) fail('Choose a future availability time');
    quiz.status = 'SCHEDULED';
  } else if (mode === 'manual') {
    quiz.status = 'AWAITING_MANUAL_START';
    quiz.availableAt = null;
  } else if (mode === 'immediate') {
    quiz.status = 'ACTIVE';
    quiz.availableAt = new Date();
  } else fail('Choose immediate, scheduled or manual');
  validateQuiz(quiz, true);
  await validateAssignments(quiz);
  quiz.publishedAt = new Date();
  await quiz.save();
  await audit(quiz.id, null, null, 'admin', 'QUIZ_PUBLISHED', {
    mode
  });
  await notifications.students(quiz, `assigned:${quiz.id}`, 'QUIZ_ASSIGNED', `Assigned: ${quiz.title}`, mode === 'immediate' ? 'Your quiz is available now.' : 'A quiz has been assigned to you. Check its schedule.');
  if (mode === 'scheduled') await notifications.reminders(quiz);
  res.json({
    Error: false,
    quiz
  });
}));
router.post('/:quizId/start', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'AWAITING_MANUAL_START') fail('Quiz is not awaiting manual start', 409);
  quiz.status = 'ACTIVE';
  quiz.availableAt = new Date();
  await quiz.save();
  await audit(quiz.id, null, null, 'admin', 'QUIZ_STARTED');
  await notifications.students(quiz, `started:${quiz.id}`, 'QUIZ_AVAILABLE', `Available: ${quiz.title}`, 'Your quiz is available now.');
  res.json({
    Error: false,
    quiz
  });
}));
router.post('/:quizId/reschedule', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  if (quiz.status !== 'SCHEDULED' || new Date(req.body.availableAt) <= new Date()) fail('Select a future date for a scheduled quiz', 409);
  quiz.availableAt = req.body.availableAt;
  quiz.closesAt = req.body.closesAt || null;
  validateQuiz(quiz, true);
  await quiz.save();
  await audit(quiz.id, null, null, 'admin', 'QUIZ_RESCHEDULED');
  await notifications.reminders(quiz);
  await notifications.students(quiz, `rescheduled:${quiz.id}:${quiz.availableAt.toISOString()}`, 'QUIZ_RESCHEDULED', `Rescheduled: ${quiz.title}`, 'The quiz schedule has changed. Check the new availability time.');
  res.json({
    Error: false,
    quiz
  });
}));
for (const action of ['close', 'cancel', 'archive']) router.post(`/:quizId/${action}`, wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const next = {
    close: ['ACTIVE', 'SCHEDULED'],
    cancel: ['SCHEDULED', 'AWAITING_MANUAL_START', 'ACTIVE'],
    archive: ['CLOSED', 'CANCELLED']
  };
  if (!next[action].includes(quiz.status)) fail('Invalid quiz state transition', 409);
  if (action === 'archive' && quiz.retakes.some(r => r.availableUntil > new Date())) fail('Wait for authorized retake windows to end', 409);
  quiz.status = {
    close: 'CLOSED',
    cancel: 'CANCELLED',
    archive: 'ARCHIVED'
  }[action];
  await quiz.save();
  if (action === 'close' || action === 'cancel') {
    const active = await Attempt.find({
      quiz: quiz.id,
      status: 'IN_PROGRESS'
    });
    for (const a of active) await finalize(a, 'QUIZ_CLOSED', id());
  }
  await audit(quiz.id, null, null, 'admin', `QUIZ_${quiz.status}`);
  if (action === 'cancel' || action === 'close') await notifications.reminders(quiz);
  if (action === 'cancel') {
    await require('../models/QuizNotification.model').deleteMany({ quiz: quiz.id, type: 'RETAKE_AVAILABLE', visibleAt: { $gt: new Date() } });
    await notifications.students(quiz, `cancelled:${quiz.id}`, 'QUIZ_CANCELLED', `Cancelled: ${quiz.title}`, 'This quiz has been cancelled.');
  }
  if (action === 'close') await notifications.admins(quiz.id, `closed:${quiz.id}`, 'QUIZ_CLOSED', `Closed: ${quiz.title}`, 'The quiz has closed. Review submissions and grading.');
  res.json({
    Error: false,
    quiz
  });
}));
router.get('/:quizId/attempts', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const attempts = await Attempt.find({
    quiz: quiz.id
  }).select('-questions -answers -optionOrder').populate('student', 'displayName username').sort({
    startedAt: -1
  }).limit(500);
  res.json({
    Error: false,
    attempts
  });
}));
router.get('/:quizId/monitor', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const attempts = await Attempt.find({
    quiz: quiz.id
  }).select('-questions -answers -optionOrder').populate('student', 'displayName');
  res.json({
    Error: false,
    serverTime: new Date(),
    assigned: quiz.assignedStudents.length,
    attempts
  });
}));
router.get('/:quizId/analytics', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const attempts = await Attempt.find({
    quiz: quiz.id
  }).select('-questions -optionOrder').populate('student', 'displayName username').lean();
  res.json({
    Error: false,
    analytics: calculateAnalytics(quiz, attempts)
  });
}));
router.get('/:quizId/export', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const attempts = await Attempt.find({
    quiz: quiz.id
  }).populate('student', 'displayName username');
  const safe = v => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}\"`;
  const rows = [['Student', 'Username', 'Attempt', 'Started', 'Submitted', 'Reason', 'Score', 'Percentage', 'Grading', 'Result'], ...attempts.map(a => [a.student?.displayName, a.student?.username, a.attemptNumber, a.startedAt?.toISOString(), a.submittedAt?.toISOString(), a.submissionReason, a.score, a.percentage, a.gradingStatus, a.resultStatus])];
  res.type('text/csv').attachment('quiz-results.csv').send(rows.map(row => row.map(safe).join(',')).join('\r\n'));
}));
router.get('/attempts/:attemptId', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  res.json({
    Error: false,
    attempt
  });
}));
router.get('/attempts/:attemptId/activity', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  const page = Math.max(1, Number(req.query.page) || 1);
  res.json({
    Error: false,
    events: await Event.find({
      attempt: attempt.id
    }).sort({
      createdAt: -1
    }).skip((page - 1) * 50).limit(50)
  });
}));
router.patch('/attempts/:attemptId/grade', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (attempt.status !== 'SUBMITTED') fail('Attempt is not submitted', 409);
  const q = attempt.questions.find(q => q.id === req.body.questionId && q.type === 'WRITTEN');
  if (!q || !Number.isFinite(req.body.awardedMarks) || req.body.awardedMarks < 0 || req.body.awardedMarks > q.marks) fail('Invalid written grade');
  if (attempt.resultStatus === 'RELEASED' && !String(req.body.reason || '').trim()) fail('A correction reason is required');
  const answer = attempt.answers.get(q.id) || {};
  const previous = answer.awardedMarks ?? null;
  attempt.answers.set(q.id, {
    ...answer,
    awardedMarks: req.body.awardedMarks,
    feedback: String(req.body.feedback || '').slice(0, 2000)
  });
  grade(attempt);
  await attempt.save();
  await audit(attempt.quiz, attempt.id, attempt.student, 'admin', 'GRADE_UPDATED', {
    questionId: q.id,
    previousMarks: previous,
    newMarks: req.body.awardedMarks,
    reason: req.body.reason || null
  });
  if (attempt.resultStatus === 'RELEASED') await notifications.oneStudent(attempt.student, attempt.quiz, `corrected:${attempt.id}:${Date.now()}`, 'RESULT_CORRECTED', 'A released quiz result was corrected', 'Your instructor updated a released result. Open your result to see the current score.', `/student/quiz-attempts/${attempt.id}`);
  res.json({
    Error: false,
    attempt
  });
}));
router.post('/attempts/:attemptId/release-result', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (attempt.status !== 'SUBMITTED' || attempt.gradingStatus !== 'GRADED' || attempt.recovery?.status === 'UNDER_REVIEW') fail('Complete grading and recovery review first', 409);
  attempt.resultStatus = 'RELEASED';
  attempt.releasedAt = new Date();
  await attempt.save();
  await audit(attempt.quiz, attempt.id, attempt.student, 'admin', 'RESULT_RELEASED');
  await notifications.oneStudent(attempt.student, attempt.quiz, `released:${attempt.id}`, 'RESULT_RELEASED', 'Quiz result released', 'Your result is ready to view.', `/student/quiz-attempts/${attempt.id}`);
  res.json({
    Error: false
  });
}));
router.post('/:quizId/release-results', wrap(async (req, res) => {
  const quiz = await getQuiz(req.params.quizId);
  const list = await Attempt.find({
    quiz: quiz.id,
    status: 'SUBMITTED',
    gradingStatus: 'GRADED',
    resultStatus: 'UNRELEASED'
  });
  let count = 0;
  for (const attempt of list) {
    if (attempt.recovery?.status === 'UNDER_REVIEW') continue;
    attempt.resultStatus = 'RELEASED';
    attempt.releasedAt = new Date();
    await attempt.save();
    await audit(quiz.id, attempt.id, attempt.student, 'admin', 'RESULT_RELEASED');
    await notifications.oneStudent(attempt.student, quiz.id, `released:${attempt.id}`, 'RESULT_RELEASED', 'Quiz result released', 'Your result is ready to view.', `/student/quiz-attempts/${attempt.id}`);
    count++;
  }
  res.json({
    Error: false,
    count
  });
}));
router.post('/attempts/:attemptId/force-submit', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (attempt.status !== 'IN_PROGRESS') fail('Attempt is already finalized', 409);
  if (!String(req.body.reason || '').trim()) fail('Reason required');
  const done = await finalize(attempt, 'ADMIN_FORCE_SUBMISSION', id());
  await audit(done.quiz, done.id, done.student, 'admin', 'FORCE_SUBMITTED', {
    reason: req.body.reason
  });
  res.json({
    Error: false,
    attempt: done
  });
}));
router.post('/attempts/:attemptId/void', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (attempt.status === 'VOIDED') fail('Attempt is already voided', 409);
  if (!String(req.body.reason || '').trim()) fail('Reason required');
  attempt.status = 'VOIDED';
  attempt.resultStatus = 'UNRELEASED';
  attempt.releasedAt = null;
  await attempt.save();
  await audit(attempt.quiz, attempt.id, attempt.student, 'admin', 'ATTEMPT_VOIDED', {
    reason: req.body.reason
  });
  res.json({
    Error: false,
    attempt
  });
}));
router.post('/attempts/:attemptId/extend-time', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  const minutes = Number(req.body.minutes);
  if (attempt.status !== 'IN_PROGRESS' || !Number.isInteger(minutes) || minutes < 1 || minutes > 480 || !String(req.body.reason || '').trim()) fail('Valid extension and reason required', 409);
  attempt.effectiveDeadlineAt = new Date(attempt.effectiveDeadlineAt.getTime() + minutes * 60000);
  await attempt.save();
  await audit(attempt.quiz, attempt.id, attempt.student, 'admin', 'TIME_EXTENDED', {
    minutes,
    reason: req.body.reason
  });
  res.json({
    Error: false,
    deadline: attempt.effectiveDeadlineAt
  });
}));
router.post('/attempts/:attemptId/authorize-retake', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (!String(req.body.reason || '').trim()) fail('Reason required');
  const from = new Date(req.body.availableFrom),
    until = new Date(req.body.availableUntil);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(until.getTime()) || until <= from || until <= new Date()) fail('Valid retake availability period required');
  const quiz = await getQuiz(attempt.quiz);
  if (!['ACTIVE', 'CLOSED'].includes(effectiveStatus(quiz))) fail('Retakes require an active or closed quiz', 409);
  if (effectiveStatus(quiz) === 'CLOSED' && await Attempt.exists({ quiz: quiz.id, resultStatus: 'RELEASED' })) fail('Duplicate the quiz for a retake after answer review has opened', 409);
  const prior = quiz.retakes.find(r => String(r.student) === String(attempt.student));
  const count = Math.max(prior?.maxAttempts || 0, attempt.attemptNumber + 1);
  const extra = Number(req.body.additionalMinutes) || 0;
  if (extra < 0 || extra > 480) fail('Invalid accommodation');
  quiz.retakes = quiz.retakes.filter(r => String(r.student) !== String(attempt.student));
  quiz.retakes.push({
    student: attempt.student,
    maxAttempts: count,
    additionalMinutes: extra,
    availableFrom: from,
    availableUntil: until
  });
  await quiz.save();
  await audit(quiz.id, attempt.id, attempt.student, 'admin', 'RETAKE_AUTHORIZED', {
    reason: req.body.reason,
    maxAttempts: count,
    additionalMinutes: extra,
    availableFrom: from,
    availableUntil: until
  });
  await notifications.oneStudent(attempt.student, quiz.id, `retake-authorized:${attempt.id}:${from.toISOString()}`, 'RETAKE_AUTHORIZED', `Retake authorized: ${quiz.title}`, 'Your instructor authorized a retake. Check its availability window.');
  await notifications.queue('student', attempt.student, `retake-available:${attempt.id}:${from.toISOString()}`, 'RETAKE_AVAILABLE', `Retake available: ${quiz.title}`, 'Your retake window is open.', `/student/quizzes/${quiz.id}`, quiz.id, from);
  res.json({
    Error: false
  });
}));
router.post('/attempts/:attemptId/resolve-recovery', wrap(async (req, res) => {
  const attempt = await getAttempt(req.params.attemptId);
  if (attempt.recovery?.status !== 'UNDER_REVIEW') fail('No recovery candidate', 409);
  if (!String(req.body.reason || '').trim()) fail('Decision reason required');
  const accepted = req.body.accept === true;
  if (accepted) {
    for (const [qid, value] of Object.entries(attempt.recovery.answers || {})) {
      const q = attempt.questions.find(q => q.id === qid);
      if (!q) continue;
      if (q.type === 'MCQ' && !q.options.some(o => o.id === value)) continue;
      if (q.type === 'WRITTEN' && (typeof value !== 'string' || value.length > q.maxCharacters)) continue;
      attempt.answers.set(qid, {
        value
      });
    }
    grade(attempt);
  }
  attempt.recovery = {
    ...attempt.recovery,
    status: 'RESOLVED',
    accepted
  };
  await attempt.save();
  await audit(attempt.quiz, attempt.id, attempt.student, 'admin', 'RECOVERY_RESOLVED', {
    accepted,
    reason: req.body.reason
  });
  res.json({
    Error: false,
    attempt
  });
}));
module.exports = router;
