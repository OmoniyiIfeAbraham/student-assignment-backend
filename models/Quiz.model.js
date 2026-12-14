const mongoose = require('mongoose');
const option = new mongoose.Schema({ id: { type: String, required: true }, text: { type: String, required: true, maxlength: 2000 } }, { _id: false });
const question = new mongoose.Schema({
  id: { type: String, required: true }, type: { type: String, enum: ['MCQ', 'WRITTEN'], required: true },
  text: { type: String, required: true, maxlength: 10000 }, marks: { type: Number, min: 0.01, max: 1000, required: true },
  codeSnippet: { type: String, maxlength: 10000 },
  imageId: { type: mongoose.Schema.Types.ObjectId },
  imageAlt: { type: String, maxlength: 300 },
  options: [option], correctOptionId: String, expectedAnswer: { type: String, maxlength: 20000 },
  rubric: { type: String, maxlength: 10000 }, explanation: { type: String, maxlength: 10000 },
  inputType: { type: String, enum: ['single', 'multiline'], default: 'multiline' },
  maxCharacters: { type: Number, min: 1, max: 20000, default: 5000 }, codeLanguage: { type: String, maxlength: 40 },
  placeholder: { type: String, maxlength: 200 },
}, { _id: false });
const schema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 }, description: { type: String, maxlength: 5000, default: '' },
  subject: { type: String, maxlength: 100 }, instructions: { type: String, maxlength: 10000, default: '' },
  durationMinutes: { type: Number, required: true, min: 1, max: 480 }, passingPercentage: { type: Number, min: 0, max: 100 },
  maxAttempts: { type: Number, min: 1, max: 20, default: 1 }, tags: [{ type: String, maxlength: 40 }],
  reminderMinutes: { type: Number, min: 0, max: 10080, default: 60 },
  assignedStudents: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Student' }],
  retakes: [{ student: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' }, maxAttempts: Number, additionalMinutes: { type: Number, default: 0 }, availableFrom: Date, availableUntil: Date }],
  questions: [question], randomizeQuestions: { type: Boolean, default: false }, randomizeOptions: { type: Boolean, default: false },
  questionCount: { type: Number, default: 0 }, totalMarks: { type: Number, default: 0 },
  strictMode: { type: Boolean, default: true }, status: { type: String, enum: ['DRAFT', 'AWAITING_MANUAL_START', 'SCHEDULED', 'ACTIVE', 'CLOSED', 'CANCELLED', 'ARCHIVED'], default: 'DRAFT' },
  availableAt: Date, lastStartAt: Date, closesAt: Date, publishedAt: Date, version: { type: Number, default: 1 },
}, { timestamps: true });
schema.index({ status: 1, availableAt: 1 });
schema.index({ assignedStudents: 1, status: 1 });
schema.pre('save', function(next) { this.questionCount = this.questions.length; this.totalMarks = this.questions.reduce((sum,q)=>sum+q.marks,0); next(); });
module.exports = mongoose.model('Quiz', schema);
