const test = require('node:test');
const assert = require('node:assert/strict');
process.env.AUTH_SECRET = 'test-only-secret-that-is-longer-than-thirty-two-characters';
const { sign, verify } = require('../lib/auth');
const { validateQuiz, validateAnswer, effectiveStatus, grade, attemptView } = require('../lib/quiz');
const Attempt = require('../models/QuizAttempt.model');

test('signed role tokens reject tampering and malformed data', () => {
  const token = sign({ role: 'student', id: 'student-a' });
  assert.equal(verify(token).id, 'student-a');
  assert.equal(verify(`${token}x`), null);
  assert.equal(verify('!.'), null);
});
test('publication requires valid assignment and answer keys', () => {
  const quiz = { title: 'Assessment', durationMinutes: 30, assignedStudents: ['a'], questions: [{ id: 'q', type: 'MCQ', text: 'Question?', marks: 2, options: [{id:'a',text:'A'}, {id:'b',text:'B'}], correctOptionId: 'a' }] };
  assert.doesNotThrow(() => validateQuiz(quiz));
  assert.throws(() => validateQuiz({...quiz, questions: []}), /questions/);
  assert.throws(() => validateQuiz({...quiz, questions: [{...quiz.questions[0], correctOptionId: 'missing'}]}), /correct option/);
  assert.throws(() => validateQuiz({...quiz, questions: [{...quiz.questions[0], imageId: '507f191e810c19729de860ea'}]}), /alternative text/);
  assert.doesNotThrow(() => validateQuiz({...quiz, questions: [{...quiz.questions[0], imageId: '507f191e810c19729de860ea', imageAlt: 'A triangle diagram'}]}));
});
test('grading stays on server and unreleased view omits grading secrets', () => {
  const a = new Attempt({ quiz: '507f191e810c19729de860ea', student: '507f1f77bcf86cd799439011', attemptNumber: 1, startKey: 'start-key-123456789', sessionId: 'session', version: 1, title: 'Sample', startedAt: new Date(), effectiveDeadlineAt: new Date(Date.now()+60000), durationMinutes: 30, questions: [
    { id: 'q1', type: 'MCQ', text: 'Choose', marks: 2, options: [{id:'a',text:'A'},{id:'b',text:'B'}], correctOptionId: 'a' },
    { id: 'q2', type: 'WRITTEN', text: 'Explain', marks: 3, expectedAnswer: 'secret', maxCharacters: 100 }
  ], questionOrder:['q1','q2'], optionOrder:{q1:['b','a']}, answers:{q1:{value:'a'},q2:{value:'response'}} });
  grade(a);
  assert.equal(a.score, 2);
  assert.equal(a.gradingStatus, 'PENDING');
  const response = JSON.stringify(attemptView(a));
  assert.doesNotMatch(response, /secret|correctOptionId|awardedMarks|rubric/);
  assert.match(response, /response/);
  assert.throws(() => validateAnswer(a, 'q1', 'missing-option'), /Invalid option/);
  assert.throws(() => validateAnswer(a, 'q2', 'x'.repeat(101)), /character limit/);
  assert.equal(validateAnswer(a, 'q2', '  code\n  indented'), '  code\n  indented');
});
test('scheduled and closing times are derived from server time', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  assert.equal(effectiveStatus({status:'SCHEDULED',availableAt:new Date('2026-12-13T11:00:00Z'),closesAt:new Date('2026-12-13T13:00:00Z')},now),'ACTIVE');
  assert.equal(effectiveStatus({status:'SCHEDULED',availableAt:new Date('2026-12-13T11:00:00Z'),closesAt:new Date('2026-12-13T11:30:00Z')},now),'CLOSED');
});
