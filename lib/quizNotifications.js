const nodemailer = require('nodemailer');
const webpush = require('web-push');
const Admin = require('../models/Admin/Admin.model');
const Student = require('../models/Student.model');
const Notification = require('../models/QuizNotification.model');
const Subscription = require('../models/QuizPushSubscription.model');

const emailEnabled = () => String(process.env.QUIZ_EMAIL_ENABLED || '').trim().toLowerCase() === 'true';
const emailReady = () => emailEnabled() && !!(process.env.SMTP_HOST && process.env.SMTP_FROM);
const shouldAttemptEmail = (account, notification) => emailEnabled() && !!account?.email && account.emailNotifications !== false && !notification.emailDeliveredAt;
const allowedPushHosts = () => new Set(String(process.env.PUSH_ALLOWED_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean));
const pushReady = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT && allowedPushHosts().size);
function allowedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && (!url.port || url.port === '443') && !url.username && !url.password && allowedPushHosts().has(url.hostname.toLowerCase());
  } catch { return false; }
}
const publicUrl = path => `${(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}${path}`;

async function queue(recipientRole, recipient, key, type, title, body, url, quiz, visibleAt = new Date()) {
  const safeTitle = String(title).replace(/[\r\n]+/g, ' ').slice(0, 200);
  const safeBody = String(body).slice(0, 500);
  try {
    await Notification.updateOne({ recipientRole, recipient, key }, { $setOnInsert: {
      recipientRole, recipient, key, type, title: safeTitle, body: safeBody, url, quiz, visibleAt,
      nextAttemptAt: visibleAt, deliveryStatus: 'PENDING'
    } }, { upsert: true });
  } catch (error) { if (error.code !== 11000) throw error; }
}
async function students(quiz, key, type, title, body, visibleAt) {
  await Promise.all(quiz.assignedStudents.map(student => queue('student', student, key, type, title, body, `/student/quizzes/${quiz.id}`, quiz.id, visibleAt)));
}
async function oneStudent(student, quiz, key, type, title, body, url) {
  await queue('student', student, key, type, title, body, url || `/student/quizzes/${quiz}`, quiz);
}
async function admins(quiz, key, type, title, body, url) {
  const recipients = await Admin.find().select('_id').lean();
  await Promise.all(recipients.map(admin => queue('admin', admin._id, key, type, title, body, url || `/admin/quizzes/${quiz}`, quiz)));
}
async function reminders(quiz) {
  await Notification.deleteMany({ quiz: quiz.id, type: 'QUIZ_REMINDER', visibleAt: { $gt: new Date() } });
  if (quiz.status !== 'SCHEDULED' || !quiz.reminderMinutes || !quiz.availableAt) return;
  const when = new Date(Math.max(Date.now(), quiz.availableAt.getTime() - quiz.reminderMinutes * 60000));
  await students(quiz, `reminder:${quiz.id}:${quiz.availableAt.toISOString()}`, 'QUIZ_REMINDER', `Upcoming: ${quiz.title}`, 'Your quiz will become available soon.', when);
}
async function deliverPending() {
  await Notification.updateMany({ deliveryStatus: 'SENDING', updatedAt: { $lt: new Date(Date.now() - 5 * 60000) } }, { $set: { deliveryStatus: 'RETRY', nextAttemptAt: new Date() } });
  for (let i = 0; i < 50; i++) {
    const n = await Notification.findOneAndUpdate({ deliveryStatus: { $in: ['PENDING', 'RETRY'] }, nextAttemptAt: { $lte: new Date() }, visibleAt: { $lte: new Date() } }, { $set: { deliveryStatus: 'SENDING' }, $inc: { deliveryAttempts: 1 } }, { sort: { nextAttemptAt: 1 }, new: true });
    if (!n) break;
    try {
      const Account = n.recipientRole === 'student' ? Student : Admin;
      const account = await Account.findById(n.recipient).select('email emailNotifications active').lean();
      if (!account || (n.recipientRole === 'student' && !account.active)) { n.deliveryStatus = 'DONE'; await n.save(); continue; }
      let retry = false;
      if (shouldAttemptEmail(account, n)) {
        if (!emailReady()) retry = true;
        else {
          try {
            const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
            await transport.sendMail({ from: process.env.SMTP_FROM, to: account.email, subject: n.title, text: `${n.body}\n\n${publicUrl(n.url)}` });
            n.emailDeliveredAt = new Date();
          } catch (error) { console.error('Quiz email delivery failed', error.message); retry = true; }
        }
      }
      const subs = await Subscription.find({ recipientRole: n.recipientRole, recipient: n.recipient, lastDeliveredNotification: { $ne: n.id } });
      if (subs.length && !n.pushDeliveredAt) {
        if (!pushReady()) retry = true;
        else {
          webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
          let failed = false;
          for (const sub of subs) {
            if (!allowedPushEndpoint(sub.endpoint)) { await sub.deleteOne(); continue; }
            try {
              await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify({ title: n.title, body: n.body, url: n.url }), { TTL: 3600 });
              sub.lastDeliveredNotification = n.id;
              await sub.save();
            } catch (error) {
              if ([404, 410].includes(error.statusCode)) await sub.deleteOne();
              else { console.error('Quiz push delivery failed', error.message); failed = true; }
            }
          }
          if (failed) retry = true;
          else n.pushDeliveredAt = new Date();
        }
      }
      n.deliveryStatus = retry ? 'RETRY' : 'DONE';
      n.nextAttemptAt = retry ? new Date(Date.now() + Math.min(3600000, 60000 * 2 ** Math.min(n.deliveryAttempts, 6))) : new Date();
      await n.save();
    } catch (error) {
      console.error('Quiz notification delivery failed', error);
      n.deliveryStatus = 'RETRY';
      n.nextAttemptAt = new Date(Date.now() + 5 * 60000);
      await n.save().catch(console.error);
    }
  }
}
module.exports = { queue, students, oneStudent, admins, reminders, deliverPending, emailEnabled, emailReady, shouldAttemptEmail, pushReady, allowedPushEndpoint };
