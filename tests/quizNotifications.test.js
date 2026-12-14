const test = require('node:test');
const assert = require('node:assert/strict');
const { allowedPushEndpoint, emailEnabled, emailReady, shouldAttemptEmail, deliverPending } = require('../lib/quizNotifications');
const Notification = require('../models/QuizNotification.model');
const Student = require('../models/Student.model');
const Subscription = require('../models/QuizPushSubscription.model');
const nodemailer = require('nodemailer');

test('push subscriptions are restricted to configured HTTPS providers', () => {
  process.env.PUSH_ALLOWED_HOSTS = 'push.example.com';
  assert.equal(allowedPushEndpoint('https://push.example.com/send/abc'), true);
  assert.equal(allowedPushEndpoint('http://push.example.com/send/abc'), false);
  assert.equal(allowedPushEndpoint('https://push.example.com.evil.test/send/abc'), false);
  assert.equal(allowedPushEndpoint('https://localhost/send/abc'), false);
  assert.equal(allowedPushEndpoint('https://push.example.com:8443/send/abc'), false);
});

test('notification worker completes without creating SMTP transport when email is off', async () => {
  const original = {
    enabled: process.env.QUIZ_EMAIL_ENABLED,
    updateMany: Notification.updateMany,
    findOneAndUpdate: Notification.findOneAndUpdate,
    findById: Student.findById,
    findSubscriptions: Subscription.find,
    createTransport: nodemailer.createTransport
  };
  let claimed = false;
  let transportCreated = false;
  const notification = { id: 'notification-one', recipientRole: 'student', recipient: 'student-one', deliveryAttempts: 1, save: async () => {} };
  try {
    process.env.QUIZ_EMAIL_ENABLED = 'false';
    Notification.updateMany = async () => {};
    Notification.findOneAndUpdate = async () => claimed ? null : (claimed = true, notification);
    Student.findById = () => ({ select: () => ({ lean: async () => ({ email: 'student@example.com', emailNotifications: true, active: true }) }) });
    Subscription.find = async () => [];
    nodemailer.createTransport = () => { transportCreated = true; throw Error('SMTP must not be used'); };
    await assert.doesNotReject(deliverPending());
    assert.equal(transportCreated, false);
    assert.equal(notification.deliveryStatus, 'DONE');
  } finally {
    if (original.enabled === undefined) delete process.env.QUIZ_EMAIL_ENABLED; else process.env.QUIZ_EMAIL_ENABLED = original.enabled;
    Notification.updateMany = original.updateMany;
    Notification.findOneAndUpdate = original.findOneAndUpdate;
    Student.findById = original.findById;
    Subscription.find = original.findSubscriptions;
    nodemailer.createTransport = original.createTransport;
  }
});

test('disabled email skips SMTP even when credentials and an address exist', () => {
  const previous = { enabled: process.env.QUIZ_EMAIL_ENABLED, host: process.env.SMTP_HOST, from: process.env.SMTP_FROM };
  try {
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_FROM = 'quizzes@example.com';
    process.env.QUIZ_EMAIL_ENABLED = 'false';
    assert.equal(emailEnabled(), false);
    assert.equal(emailReady(), false);
    assert.equal(shouldAttemptEmail({ email: 'student@example.com', emailNotifications: true }, {}), false);
    process.env.QUIZ_EMAIL_ENABLED = 'true';
    assert.equal(emailReady(), true);
    assert.equal(shouldAttemptEmail({ email: 'student@example.com', emailNotifications: true }, {}), true);
  } finally {
    for (const [key, value] of Object.entries({ QUIZ_EMAIL_ENABLED: previous.enabled, SMTP_HOST: previous.host, SMTP_FROM: previous.from })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
