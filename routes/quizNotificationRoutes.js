const express = require('express');
const mongoose = require('mongoose');
const { requireRole } = require('../lib/auth');
const Student = require('../models/Student.model');
const Admin = require('../models/Admin/Admin.model');
const Notification = require('../models/QuizNotification.model');
const Subscription = require('../models/QuizPushSubscription.model');
const { emailEnabled, emailReady, pushReady, allowedPushEndpoint } = require('../lib/quizNotifications');

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const validEmail = value => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
function routes(role) {
  const router = express.Router();
  router.use(requireRole(role));
  router.get('/config', wrap(async (req, res) => {
    const Account = role === 'student' ? Student : Admin;
    const account = await Account.findById(req.user.id).select('email emailNotifications');
    res.json({ Error: false, email: account.email || '', emailNotifications: account.emailNotifications !== false, emailEnabled: emailEnabled(), emailConfigured: emailReady(), pushConfigured: pushReady(), vapidPublicKey: pushReady() ? process.env.VAPID_PUBLIC_KEY : null });
  }));
  router.put('/settings', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!validEmail(email)) return res.status(400).json({ Error: 'Enter a valid email address' });
    const Account = role === 'student' ? Student : Admin;
    await Account.updateOne({ _id: req.user.id }, { $set: { email, emailNotifications: req.body.emailNotifications !== false } });
    res.json({ Error: false });
  }));
  router.get('/', wrap(async (req, res) => {
    const filter = { recipientRole: role, recipient: req.user.id, visibleAt: { $lte: new Date() } };
    const [items, unread] = await Promise.all([Notification.find(filter).select('-deliveryStatus -nextAttemptAt -deliveryAttempts').sort({ visibleAt: -1 }).limit(50).lean(), Notification.countDocuments({ ...filter, readAt: null })]);
    res.json({ Error: false, notifications: items, unread });
  }));
  router.patch('/:notificationId/read', wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.notificationId)) return res.status(400).json({ Error: 'Invalid notification ID' });
    await Notification.updateOne({ _id: req.params.notificationId, recipientRole: role, recipient: req.user.id }, { $set: { readAt: new Date() } });
    res.json({ Error: false });
  }));
  router.post('/read-all', wrap(async (req, res) => {
    await Notification.updateMany({ recipientRole: role, recipient: req.user.id, visibleAt: { $lte: new Date() }, readAt: null }, { $set: { readAt: new Date() } });
    res.json({ Error: false });
  }));
  router.post('/subscriptions', wrap(async (req, res) => {
    if (!pushReady()) return res.status(503).json({ Error: 'Push notifications are not configured' });
    const { endpoint, keys } = req.body;
    if (typeof endpoint !== 'string' || endpoint.length > 2048 || !allowedPushEndpoint(endpoint) || !/^[A-Za-z0-9_-]{30,}={0,2}$/.test(keys?.p256dh || '') || !/^[A-Za-z0-9_-]{10,}={0,2}$/.test(keys?.auth || '')) return res.status(400).json({ Error: 'Invalid push subscription or provider host' });
    await Subscription.findOneAndUpdate({ endpoint }, { $set: { endpoint, keys, recipientRole: role, recipient: req.user.id, lastDeliveredNotification: null } }, { upsert: true });
    res.json({ Error: false });
  }));
  router.get('/subscriptions', wrap(async (req, res) => {
    const endpoint = String(req.query.endpoint || '');
    const subscribed = endpoint ? !!(await Subscription.exists({ endpoint, recipientRole: role, recipient: req.user.id })) : false;
    res.json({ Error: false, subscribed });
  }));
  router.delete('/subscriptions', wrap(async (req, res) => {
    await Subscription.deleteOne({ endpoint: String(req.body.endpoint || ''), recipientRole: role, recipient: req.user.id });
    res.json({ Error: false });
  }));
  return router;
}
module.exports = routes;
