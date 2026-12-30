'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

function hashPassword(password, explicitSalt = null) {
  const salt = explicitSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function passwordVersion(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash || '')).digest('hex').slice(0, 16);
}

function createSignedSessionToken(secret, { sid, user_id, email, name, role, exp, pv }) {
  const payloadJson = JSON.stringify({ sid, uid: user_id, email, name, role, exp, pv });
  const payloadB64 = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `hd1.${payloadB64}.${sigB64}`;
}

function verifySignedSessionToken(secret, token) {
  if (typeof token !== 'string' || !token.startsWith('hd1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedB64, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!data || typeof data.exp !== 'number' || data.exp <= Date.now()) return null;
    if (!data.sid || !Number.isInteger(data.uid) || !data.email) return null;
    return data;
  } catch {
    return null;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function buildSessionCookie(name, token, maxAgeSeconds, secure = false) {
  const maxAgePart = maxAgeSeconds != null ? `; Max-Age=${maxAgeSeconds}` : '';
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${maxAgePart}${secure ? '; Secure' : ''}`;
}

function createMathCaptcha(secret, ttlMs = 10 * 60 * 1000) {
  const a = crypto.randomInt(1, 10);
  const b = crypto.randomInt(1, 10);
  const answer = a + b;
  const expiresAt = Date.now() + ttlMs;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${answer}.${expiresAt}`)
    .digest('hex');
  return {
    question: `${a} + ${b} = ?`,
    token: `${expiresAt}.${sig}`,
  };
}

function verifyMathCaptcha(secret, token, rawAnswer) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const [expiresStr, sigHex] = token.split('.');
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || !/^[a-f0-9]{64}$/i.test(sigHex || '')) {
    return false;
  }
  const answerStr = String(rawAnswer ?? '').trim();
  if (!/^-?\d+$/.test(answerStr)) return false;
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${Number(answerStr)}.${expiresAt}`)
    .digest('hex');
  const sigBuf = Buffer.from(sigHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

function generateResetCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function verifyTokenHashEqual(rawValue, storedHashHex) {
  if (!storedHashHex || !/^[a-f0-9]{64}$/i.test(storedHashHex)) return false;
  const candidateBuf = Buffer.from(hashToken(String(rawValue || '').trim()), 'hex');
  const storedBuf = Buffer.from(storedHashHex, 'hex');
  if (candidateBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

function clearSessionCookie(name, secure = false) {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

function sanitizeDisplayFileName(rawName) {
  const base = path.basename(String(rawName || 'attachment')).replace(/[\r\n\0"\\/<>:|?*]/g, '_').trim();
  if (!base || base === '.' || base === '..') return 'attachment.txt';
  return base.slice(0, 140);
}

function matchesMagicBytes(buffer, ext) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  if (ext === '.png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === '.gif') {
    const hdr = buffer.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (ext === '.webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (ext === '.pdf') {
    return buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
  if (ext === '.docx') {
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  }
  if (ext === '.doc') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0
    );
  }
  // Plain text / CSV: reject obvious binary NUL bytes in prefix
  if (ext === '.txt' || ext === '.csv') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 512));
    return !sample.includes(0);
  }
  return false;
}

function validateAttachment(file, config) {
  if (!file || !file.data) {
    return { ok: false, error: 'Attachment file is empty.' };
  }
  if (file.data.length === 0) {
    return { ok: false, error: 'Attachment file cannot be empty (0 bytes).' };
  }
  if (file.data.length > config.maxUploadBytes) {
    const maxMb = (config.maxUploadBytes / (1024 * 1024)).toFixed(0);
    return { ok: false, error: `Attachment exceeds maximum size of ${maxMb} MB.` };
  }

  const cleanName = sanitizeDisplayFileName(file.filename);
  const ext = path.extname(cleanName).toLowerCase();
  if (!ext || !config.allowedExtensions.has(ext)) {
    return {
      ok: false,
      error: `File type "${ext || 'unknown'}" is not allowed. Allowed types: ${Array.from(config.allowedExtensions).join(', ')}.`,
    };
  }

  const declaredMime = String(file.contentType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const allowedMimes = config.allowedMimeByExtension[ext] || [];
  if (declaredMime !== 'application/octet-stream' && !allowedMimes.includes(declaredMime)) {
    return {
      ok: false,
      error: `MIME type "${declaredMime}" does not match allowed types for "${ext}".`,
    };
  }

  if (!matchesMagicBytes(file.data, ext)) {
    return {
      ok: false,
      error: `File content does not match the "${ext}" format. Please upload a valid file.`,
    };
  }

  const canonicalMime = allowedMimes[0] || 'application/octet-stream';
  return { ok: true, cleanName, ext, mimeType: canonicalMime, size: file.data.length };
}

function escapeCsvCell(value) {
  let str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function validateOriginIfPresent(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser / same-origin curl clients
  const host = req.headers.host;
  if (!host) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

module.exports = {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  passwordVersion,
  createSignedSessionToken,
  verifySignedSessionToken,
  hashToken,
  parseCookies,
  buildSessionCookie,
  clearSessionCookie,
  createMathCaptcha,
  verifyMathCaptcha,
  generateResetCode,
  verifyTokenHashEqual,
  sanitizeDisplayFileName,
  validateAttachment,
  escapeCsvCell,
  validateOriginIfPresent,
  normalizeEmail,
  isValidEmail,
};
