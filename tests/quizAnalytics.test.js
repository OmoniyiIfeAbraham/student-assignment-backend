const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateAnalytics } = require('../lib/quizAnalytics');

test('analytics uses graded scores and correct question denominators', () => {
  const quiz = { assignedStudents: ['s1', 's2', 's3'], passingPercentage: 70, questions: [
    { id: 'q1', type: 'MCQ', text: 'Choose', marks: 2, correctOptionId: 'a', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] },
    { id: 'q2', type: 'WRITTEN', text: 'Explain', marks: 3 }
  ] };
  const attempts = [
    { student: 's1', attemptNumber: 1, status: 'SUBMITTED', gradingStatus: 'GRADED', resultStatus: 'RELEASED', percentage: 80, startedAt: new Date('2026-01-01T10:00:00Z'), submittedAt: new Date('2026-01-01T10:10:00Z'), submissionReason: 'MANUAL_SUBMISSION', answers: { q1: { value: 'a', awardedMarks: 2 }, q2: { value: 'answer', awardedMarks: 2 } } },
    { student: 's2', attemptNumber: 1, status: 'SUBMITTED', gradingStatus: 'PENDING', resultStatus: 'UNRELEASED', percentage: 0, startedAt: new Date('2026-01-01T10:00:00Z'), submittedAt: new Date('2026-01-01T10:20:00Z'), submissionReason: 'PAGE_HIDDEN', answers: { q1: { value: 'b', awardedMarks: 0 }, q2: { value: 'ungraded' } } }
  ];
  const data = calculateAnalytics(quiz, attempts);
  assert.equal(data.participationRate, 66.67);
  assert.equal(data.completionRate, 100);
  assert.equal(data.average, 80);
  assert.equal(data.passingRate, 100);
  assert.equal(data.averageCompletionMinutes, 15);
  assert.equal(data.interruptedAttempts, 1);
  assert.equal(data.questionPerformance[0].correctRate, 50);
  assert.equal(data.questionPerformance[0].options[0].percentage, 50);
  assert.equal(data.questionPerformance[1].averageAwardedMarks, 2);
  assert.equal(data.questionPerformance[1].gradingCompletionRate, 50);
  assert.equal(data.questionPerformance[1].awaitingGrading, 1);
});
