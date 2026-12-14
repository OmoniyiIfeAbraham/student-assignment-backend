const crypto = require('crypto');
const Quiz = require('../models/Quiz.model');
const Attempt = require('../models/QuizAttempt.model');
const Event = require('../models/QuizEvent.model');
const notifications = require('./quizNotifications');
const id = () => crypto.randomUUID();
const fail = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};
const audit = (quiz, attempt, student, actor, type, details, source = 'verified') => Event.create({
  quiz,
  attempt,
  student,
  actor,
  type,
  details,
  source
});
const shuffle = items => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
function effectiveStatus(quiz, now = new Date()) {
  if (quiz.status === 'SCHEDULED' && quiz.availableAt <= now) return quiz.closesAt && quiz.closesAt <= now ? 'CLOSED' : 'ACTIVE';
  if (quiz.status === 'ACTIVE' && quiz.closesAt && quiz.closesAt <= now) return 'CLOSED';
  return quiz.status;
}
function validateQuiz(input, publishing = true) {
  if (!input.title?.trim() || !Number.isInteger(Number(input.durationMinutes)) || input.durationMinutes < 1 || input.durationMinutes > 480) fail('Title and a duration of 1–480 minutes are required');
  if (!publishing) return;
  if (!Array.isArray(input.assignedStudents) || !input.assignedStudents.length) fail('Assign at least one student');
  if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 200) fail('Add 1–200 questions');
  const seen = new Set();
  for (const q of input.questions) {
    if (!q.id || seen.has(q.id) || !q.text?.trim() || !Number.isFinite(Number(q.marks)) || q.marks <= 0) fail('Every question needs a unique ID, text and positive marks');
    seen.add(q.id);
    if (q.imageId && (!q.imageAlt?.trim() || q.imageAlt.length > 300)) fail('Add image alternative text for every question image');
    if (q.type === 'MCQ') {
      if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8 || q.options.some(o => !o.id || !o.text?.trim())) fail('Multiple choice needs 2–8 complete options');
      if (new Set(q.options.map(o => o.id)).size !== q.options.length || !q.options.some(o => o.id === q.correctOptionId)) fail('Select one valid correct option');
    } else if (q.type === 'WRITTEN') {
      if (!['single', 'multiline'].includes(q.inputType) || !Number.isInteger(q.maxCharacters) || q.maxCharacters < 1 || q.maxCharacters > 20000) fail('Invalid written-answer configuration');
    } else fail('Unsupported question type');
  }
  if (input.closesAt && new Date(input.closesAt) <= new Date()) fail('Closing time must be in the future');
  if (input.availableAt && input.closesAt && new Date(input.availableAt) >= new Date(input.closesAt)) fail('Closing time must follow availability');
  if (input.lastStartAt && input.closesAt && new Date(input.lastStartAt) > new Date(input.closesAt)) fail('Last start cannot follow closing time');
  if (input.lastStartAt && input.availableAt && new Date(input.lastStartAt) < new Date(input.availableAt)) fail('Last start cannot precede availability');
}
function publicQuestions(attempt) {
  return attempt.questionOrder.map(qid => {
    const q = attempt.questions.find(item => item.id === qid);
    return {
      id: q.id,
      type: q.type,
      text: q.text,
      marks: q.marks,
      codeSnippet: q.codeSnippet,
      imageId: q.imageId,
      imageAlt: q.imageAlt,
      inputType: q.inputType,
      maxCharacters: q.maxCharacters,
      codeLanguage: q.codeLanguage,
      placeholder: q.placeholder,
      options: q.type === 'MCQ' ? attempt.optionOrder.get(q.id).map(oid => q.options.find(o => o.id === oid)) : undefined
    };
  });
}
function attemptView(attempt) {
  return {
    id: attempt.id,
    quizId: String(attempt.quiz),
    title: attempt.title,
    version: attempt.version,
    status: attempt.status,
    startedAt: attempt.startedAt,
    effectiveDeadlineAt: attempt.effectiveDeadlineAt,
    serverTime: new Date(),
    durationMinutes: attempt.durationMinutes,
    strictMode: attempt.strictMode,
    sessionId: attempt.sessionId,
    questions: publicQuestions(attempt),
    answers: Object.fromEntries([...attempt.answers].map(([qid, answer]) => [qid, answer?.value ?? null])),
    revision: attempt.revision,
    submittedAt: attempt.submittedAt,
    submissionReason: attempt.submissionReason,
    gradingStatus: attempt.gradingStatus,
    resultStatus: attempt.resultStatus,
    recoveryStatus: attempt.recovery?.status || 'NONE'
  };
}
function validateAnswer(attempt, questionId, value) {
  const q = attempt.questions.find(item => item.id === questionId);
  if (!q) fail('Question does not belong to this attempt');
  if (value === null || value === '') return null;
  if (typeof value !== 'string') fail('Answer must be text');
  if (q.type === 'MCQ' && !q.options.some(o => o.id === value)) fail('Invalid option identifier');
  if (q.type === 'WRITTEN' && value.length > q.maxCharacters) fail('Answer exceeds character limit');
  return value;
}
function grade(attempt) {
  let score = 0,
    pending = 0,
    written = 0;
  for (const q of attempt.questions) {
    const answer = attempt.answers.get(q.id);
    if (q.type === 'MCQ') {
      const marks = answer?.value === q.correctOptionId ? q.marks : 0;
      attempt.answers.set(q.id, {
        ...(answer || {}),
        awardedMarks: marks
      });
      score += marks;
    } else if (!answer?.value) attempt.answers.set(q.id, {
      ...(answer || {}),
      awardedMarks: 0
    });else if (answer.awardedMarks === undefined || answer.awardedMarks === null) pending++;else {
      score += answer.awardedMarks;
      written++;
    }
  }
  attempt.score = Math.round(score * 100) / 100;
  const total = attempt.questions.reduce((sum, q) => sum + q.marks, 0);
  attempt.percentage = Math.round(score / total * 10000) / 100;
  attempt.gradingStatus = pending ? written ? 'PARTIALLY_GRADED' : 'PENDING' : 'GRADED';
}
async function finalize(attempt, reason, submissionId, source = 'verified') {
  if (attempt.status !== 'IN_PROGRESS') return attempt;
  const now = new Date();
  const claimed = await Attempt.findOneAndUpdate({
    _id: attempt.id,
    status: 'IN_PROGRESS'
  }, {
    $set: {
      status: 'SUBMITTED',
      submittedAt: now,
      submissionReason: reason,
      submissionId
    }
  }, {
    new: true
  });
  if (!claimed) return Attempt.findById(attempt.id);
  grade(claimed);
  await claimed.save();
  await audit(claimed.quiz, claimed.id, claimed.student, 'server', 'SUBMISSION_COMPLETED', {
    reason
  }, source);
  const quiz = await Quiz.findById(claimed.quiz).select('title');
  if (quiz) {
    await notifications.admins(quiz.id, `submission:${claimed.id}`, 'QUIZ_SUBMITTED', `Submission: ${quiz.title}`, 'A student submitted a quiz. Review the attempt.');
    if (claimed.gradingStatus !== 'GRADED') await notifications.admins(quiz.id, `grading:${claimed.id}`, 'GRADING_REQUIRED', `Grading needed: ${quiz.title}`, 'A written response is awaiting grading.');
    if (reason !== 'MANUAL_SUBMISSION') await notifications.admins(quiz.id, `interrupted:${claimed.id}`, 'ATTEMPT_INTERRUPTED', `Attempt ended: ${quiz.title}`, `An attempt ended with reason ${reason.replaceAll('_', ' ').toLowerCase()}.`);
  }
  return claimed;
}
async function expire(attempt) {
  if (attempt.status === 'IN_PROGRESS' && attempt.effectiveDeadlineAt <= new Date()) return finalize(attempt, 'SERVER_DEADLINE_ENFORCED', id());
  return attempt;
}
async function reconcile() {
  const expired = await Attempt.find({
    status: 'IN_PROGRESS',
    effectiveDeadlineAt: {
      $lte: new Date()
    }
  }).limit(100);
  for (const attempt of expired) await expire(attempt);
  const tolerance = Math.max(60, Math.min(3600, Number(process.env.QUIZ_HEARTBEAT_TIMEOUT_SECONDS) || 120));
  const stale = await Attempt.find({
    status: 'IN_PROGRESS',
    strictMode: true,
    lastHeartbeatAt: {
      $lte: new Date(Date.now() - tolerance * 1000)
    }
  }).limit(100);
  for (const attempt of stale) await finalize(attempt, 'CONNECTION_TIMEOUT', id());
  const incomplete = await Attempt.find({
    status: 'SUBMITTED',
    score: null
  }).limit(100);
  for (const attempt of incomplete) {
    grade(attempt);
    await attempt.save();
  }
  const activating = await Quiz.find({ status: 'SCHEDULED', availableAt: { $lte: new Date() }, $or: [{ closesAt: null }, { closesAt: { $gt: new Date() } }] }).select('title assignedStudents');
  await Quiz.updateMany({
    status: 'SCHEDULED',
    availableAt: {
      $lte: new Date()
    },
    $or: [{
      closesAt: null
    }, {
      closesAt: {
        $gt: new Date()
      }
    }]
  }, {
    $set: {
      status: 'ACTIVE'
    }
  });
  for (const quiz of activating) if (await Quiz.exists({ _id: quiz.id, status: 'ACTIVE' })) await notifications.students(quiz, `available:${quiz.id}`, 'QUIZ_AVAILABLE', `Available: ${quiz.title}`, 'Your scheduled quiz is available now.');
  const closing = await Quiz.find({ status: { $in: ['SCHEDULED', 'ACTIVE'] }, closesAt: { $lte: new Date() } }).select('title');
  await Quiz.updateMany({
    status: {
      $in: ['SCHEDULED', 'ACTIVE']
    },
    closesAt: {
      $lte: new Date()
    }
  }, {
    $set: {
      status: 'CLOSED'
    }
  });
  for (const quiz of closing) if (await Quiz.exists({ _id: quiz.id, status: 'CLOSED' })) await notifications.admins(quiz.id, `closed:${quiz.id}`, 'QUIZ_CLOSED', `Closed: ${quiz.title}`, 'The scheduled quiz has closed. Review submissions and grading.');
}
module.exports = {
  id,
  fail,
  audit,
  shuffle,
  effectiveStatus,
  validateQuiz,
  attemptView,
  validateAnswer,
  grade,
  finalize,
  expire,
  reconcile
};
