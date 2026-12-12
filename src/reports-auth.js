const crypto = require('node:crypto');

const SESSION_MS = 2 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;

function createReportsAuth({ password, viewerPassword, sessionSecret, secure }) {
  const configurationError = password && (typeof password !== 'string' || password.length < 5)
    ? 'AUTH_INFORMES_PASSWORD debe tener al menos 5 caracteres'
    : secure && password && password === viewerPassword
      ? 'AUTH_INFORMES_PASSWORD debe ser distinta de AUTH_VIEWER_PASSWORD'
      : null;
  const configured = Boolean(password) && !configurationError;
  const cookieName = secure ? '__Host-fs_reports' : 'fs_reports';
  const mainCookieName = secure ? '__Host-fs_session' : 'fs_session';
  const digest = configured ? crypto.createHash('sha256').update(password).digest() : null;
  const fingerprint = configured ? digest.toString('base64url').slice(0, 16) : null;
  const failures = new Map();
  const sign = (payload) => crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  const cookie = (req, name) => (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || null;
  const sessionHash = (req) => {
    const token = cookie(req, mainCookieName);
    return token ? crypto.createHash('sha256').update(token).digest('base64url') : null;
  };
  const equal = (left, right) => Buffer.isBuffer(left) && Buffer.isBuffer(right) &&
    left.length === right.length && crypto.timingSafeEqual(left, right);

  function unlocked(req) {
    if (!configured) return false;
    const value = cookie(req, cookieName);
    const session = sessionHash(req);
    if (!value || !session || value.length > 1000) return false;
    const [payload, signature] = value.split('.');
    if (!payload || !signature || !equal(Buffer.from(sign(payload)), Buffer.from(signature))) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return data.exp > Date.now() && data.fp === fingerprint && data.session === session;
    } catch { return false; }
  }

  function unlock(req, res) {
    if (!configured) return res.status(503).json({ error: configurationError || 'Configura AUTH_INFORMES_PASSWORD en Railway' });
    const candidate = req.body?.password;
    if (typeof candidate !== 'string' || candidate.length > 256) {
      return res.status(400).json({ error: 'Ingresa la contraseña de informes' });
    }
    const key = req.ip;
    const now = Date.now();
    const prior = failures.get(key);
    const attempt = prior && prior.until > now ? prior : { count: 0, until: now + WINDOW_MS };
    if (attempt.count >= MAX_FAILURES) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    const candidateDigest = crypto.createHash('sha256').update(candidate).digest();
    if (!equal(candidateDigest, digest)) {
      failures.set(key, { count: attempt.count + 1, until: attempt.until });
      return res.status(401).json({ error: 'Contraseña de informes incorrecta' });
    }
    failures.delete(key);
    const payload = Buffer.from(JSON.stringify({ exp: now + SESSION_MS, fp: fingerprint,
      session: sessionHash(req) })).toString('base64url');
    res.setHeader('Set-Cookie', `${cookieName}=${payload}.${sign(payload)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`);
    return res.json({ unlocked: true });
  }

  function clearCookie(res) {
    res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
  }

  function lock(_req, res) {
    clearCookie(res);
    res.json({ unlocked: false });
  }

  function requireUnlocked(req, res, next) {
    if (unlocked(req)) return next();
    return res.status(403).json({ error: 'Desbloquea Informes generales para consultar estos datos' });
  }

  return { configured, configurationError, unlocked, unlock, lock, clearCookie, requireUnlocked };
}

module.exports = { createReportsAuth };
