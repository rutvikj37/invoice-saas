/**
 * Small in-memory fixed-window rate limiter (no extra dependency).
 * Per process: with several PM2 instances each one counts separately, which still
 * caps brute force at (limit × instances). Move to Redis if the app scales out.
 */
export function rateLimit({ windowMs, max, key = (req) => req.ip, message = 'Too many attempts. Please wait a few minutes and try again.' }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const k = String(key(req) || 'unknown');
    const now = Date.now();
    let entry = hits.get(k);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(k, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: message, code: 'RATE_LIMITED' });
    }
    next();
  };
}

const emailKey = (req) => `${String(req.body?.email || '').trim().toLowerCase()}`;

/** Per IP: login, OTP and reset endpoints together. */
export const authIpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });
/** Per email: stops a distributed guesser concentrating on one account. */
export const authEmailLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, key: emailKey });
/** Per email: how often a new code can be mailed. */
export const otpSendLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, key: emailKey, message: 'Too many codes requested for this email. Please wait 15 minutes.' });
