const round = n => Math.round(n * 100) / 100;
const percent = (part, total) => total ? round(part / total * 100) : null;
const average = values => values.length ? round(values.reduce((sum, n) => sum + n, 0) / values.length) : null;
const answerFor = (attempt, id) => attempt.answers instanceof Map ? attempt.answers.get(id) : attempt.answers?.[id];
const submitted = attempt => attempt.status === 'SUBMITTED';

function calculateAnalytics(quiz, attempts) {
  const assigned = quiz.assignedStudents.length;
  const assignedIds = new Set(quiz.assignedStudents.map(String));
  const valid = attempts.filter(a => assignedIds.has(String(a.student?._id || a.student)));
  const startedStudents = new Set(valid.map(a => String(a.student?._id || a.student)));
  const completedStudents = new Set(valid.filter(submitted).map(a => String(a.student?._id || a.student)));
  const submissions = valid.filter(submitted);
  const graded = submissions.filter(a => a.gradingStatus === 'GRADED' && Number.isFinite(a.percentage));
  const scores = graded.map(a => a.percentage).sort((a, b) => a - b);
  const times = submissions.filter(a => a.startedAt && a.submittedAt).map(a => (new Date(a.submittedAt) - new Date(a.startedAt)) / 60000).filter(n => n >= 0 && Number.isFinite(n));
  const reasons = {};
  for (const a of submissions) reasons[a.submissionReason || 'UNKNOWN'] = (reasons[a.submissionReason || 'UNKNOWN'] || 0) + 1;
  const latest = new Map();
  for (const a of [...valid].sort((a, b) => new Date(a.startedAt) - new Date(b.startedAt))) latest.set(String(a.student?._id || a.student), a);
  const completionStatus = { notStarted: assigned - startedStudents.size, inProgress: 0, submitted: 0, voided: 0 };
  for (const a of latest.values()) if (a.status === 'IN_PROGRESS') completionStatus.inProgress++; else if (a.status === 'SUBMITTED') completionStatus.submitted++; else completionStatus.voided++;
  const buckets = [{ label: '0–19', min: 0, max: 20 }, { label: '20–39', min: 20, max: 40 }, { label: '40–59', min: 40, max: 60 }, { label: '60–69', min: 60, max: 70 }, { label: '70–79', min: 70, max: 80 }, { label: '80–89', min: 80, max: 90 }, { label: '90–99', min: 90, max: 100 }, { label: '100', min: 100, max: 101 }];
  const scoreDistribution = buckets.map(b => ({ label: b.label, count: scores.filter(s => s >= b.min && s < b.max).length }));
  const questionPerformance = quiz.questions.map(q => {
    const answers = submissions.map(a => answerFor(a, q.id));
    const answered = answers.filter(a => a?.value != null && a.value !== '').length;
    const unanswered = submissions.length - answered;
    if (q.type === 'MCQ') {
      const correct = answers.filter(a => a?.value === q.correctOptionId).length;
      return { id: q.id, text: q.text, type: q.type, marks: q.marks, submittedAttempts: submissions.length, answered, unanswered, correct, incorrect: answered - correct, correctRate: percent(correct, answered), options: q.options.map(o => ({ id: o.id, text: o.text, correct: o.id === q.correctOptionId, count: answers.filter(a => a?.value === o.id).length, percentage: percent(answers.filter(a => a?.value === o.id).length, answered) })) };
    }
    const marked = answers.filter(a => Number.isFinite(a?.awardedMarks));
    const requiringManual = answers.filter(a => a?.value != null && a.value !== '');
    const manuallyGraded = requiringManual.filter(a => Number.isFinite(a.awardedMarks));
    return { id: q.id, text: q.text, type: q.type, marks: q.marks, submittedAttempts: submissions.length, answered, unanswered, averageAwardedMarks: average(marked.map(a => a.awardedMarks)), gradingCompletionRate: percent(manuallyGraded.length, requiringManual.length), awaitingGrading: requiringManual.length - manuallyGraded.length };
  });
  const performance = [...latest.values()].map(a => ({ studentId: String(a.student?._id || a.student), studentName: a.student?.displayName || a.student?.username || 'Student', status: a.status, attemptNumber: a.attemptNumber, percentage: a.gradingStatus === 'GRADED' ? a.percentage : null, gradingStatus: a.gradingStatus })).sort((a, b) => a.studentName.localeCompare(b.studentName));
  const mid = Math.floor(scores.length / 2);
  return {
    assigned, startedStudents: startedStudents.size, completedStudents: completedStudents.size,
    participationRate: percent(startedStudents.size, assigned), completionRate: percent(completedStudents.size, startedStudents.size),
    submitted: submissions.length, graded: graded.length, released: submissions.filter(a => a.resultStatus === 'RELEASED').length,
    average: average(scores), median: scores.length ? round(scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2) : null,
    highest: scores.at(-1) ?? null, lowest: scores[0] ?? null,
    passingRate: quiz.passingPercentage == null ? null : percent(graded.filter(a => a.percentage >= quiz.passingPercentage).length, graded.length),
    averageCompletionMinutes: average(times), normalSubmissions: reasons.MANUAL_SUBMISSION || 0,
    automaticSubmissions: submissions.filter(a => !['MANUAL_SUBMISSION', 'ADMIN_FORCE_SUBMISSION'].includes(a.submissionReason)).length,
    interruptedAttempts: submissions.filter(a => ['PAGE_HIDDEN', 'FULLSCREEN_EXIT', 'NAVIGATION_AWAY', 'PAGE_RELOAD_DETECTED', 'CONCURRENT_SESSION', 'CONNECTION_TIMEOUT', 'UNKNOWN_INTERRUPTION'].includes(a.submissionReason)).length,
    recoverySubmissions: submissions.filter(a => a.recovery?.status).length,
    pendingRecovery: submissions.filter(a => a.recovery?.status === 'UNDER_REVIEW').length,
    gradingCompletionRate: percent(graded.length, submissions.length), resultReleaseRate: percent(submissions.filter(a => a.resultStatus === 'RELEASED').length, submissions.length),
    reasons, scoreDistribution, completionStatus, questionPerformance, performance,
    denominators: { participationRate: 'Assigned students', completionRate: 'Students who started at least one attempt', scoreStatistics: 'Fully graded submitted attempts, including retakes', passingRate: 'Fully graded submitted attempts', questionStatistics: 'Submitted attempts', optionPercentage: 'Attempts that answered the question', gradingCompletionRate: 'Submitted attempts', resultReleaseRate: 'Submitted attempts' }
  };
}
module.exports = { calculateAnalytics };
