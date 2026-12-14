const hits = new Map();
function rateLimit(limit, windowMs, includeUsername = false) {
  return (req, res, next) => {
    const now = Date.now();
    const scope = `${req.ip}:${req.path}:${includeUsername ? String(req.body?.username || '').toLowerCase().slice(0, 80) : '*'}`;
    const entry = hits.get(scope);
    const current = !entry || entry.expires <= now ? { count: 0, expires: now + windowMs } : entry;
    current.count++;
    hits.set(scope, current);
    if (hits.size > 10000) for (const [key, value] of hits) if (value.expires <= now) hits.delete(key);
    if (current.count > limit) return res.status(429).json({ Error: 'Too many requests. Please try again later.' });
    next();
  };
}
module.exports = rateLimit;
