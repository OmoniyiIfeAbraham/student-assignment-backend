const crypto = require('crypto');
const Student = require('../models/Student.model');
const Admin = require('../models/Admin/Admin.model');

function secret() {
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32 || process.env.AUTH_SECRET.startsWith('replace-')) throw new Error('AUTH_SECRET must be a unique secret of at least 32 characters');
  return process.env.AUTH_SECRET;
}
function sign(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(data).digest('base64url');
  return `${data}.${mac}`;
}
function verify(token) {
  try {
    const [data, signature] = String(token || '').split('.');
    if (!data || !signature) return null;
    const expected = crypto.createHmac('sha256', secret()).update(data).digest();
    const received = Buffer.from(signature, 'base64url');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
    const claims = JSON.parse(Buffer.from(data, 'base64url').toString());
    return claims.exp > Date.now() ? claims : null;
  } catch { return null; }
}
function requireRole(role) {
  return async (req, res, next) => {
    try {
      const token = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
      const claims = verify(token);
      if (!claims || claims.role !== role) return res.status(401).json({ Error: 'Authentication required' });
      if (role === 'admin' && !(await Admin.exists({ _id: claims.id }))) return res.status(401).json({ Error: 'Admin account is inactive' });
      if (role === 'student' && !(await Student.exists({ _id: claims.id, active: true }))) return res.status(401).json({ Error: 'Student account is inactive' });
      req.user = claims;
      next();
    } catch (error) { next(error); }
  };
}
module.exports = { sign, verify, requireRole };
