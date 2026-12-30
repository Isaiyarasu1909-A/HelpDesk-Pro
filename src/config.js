'use strict';

const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');

function resolveCaptchaSecret(overrides) {
  if (overrides.captchaSecret) return overrides.captchaSecret;
  if (process.env.HELPDESK_CAPTCHA_SECRET) return process.env.HELPDESK_CAPTCHA_SECRET;
  if (process.env.VERCEL_DEPLOYMENT_ID) {
    return crypto.createHash('sha256').update(`helpdesk-captcha:${process.env.VERCEL_DEPLOYMENT_ID}`).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

function resolveSessionSecret(overrides) {
  if (overrides.sessionSecret) return overrides.sessionSecret;
  if (process.env.HELPDESK_SESSION_SECRET) return process.env.HELPDESK_SESSION_SECRET;
  if (process.env.VERCEL_PROJECT_ID) {
    return crypto.createHash('sha256').update(`helpdesk-session:${process.env.VERCEL_PROJECT_ID}`).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

function createConfig(overrides = {}) {
  const isServerless = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
  const defaultDataDir = isServerless ? path.join('/tmp', 'helpdesk-data') : path.join(ROOT_DIR, 'data');
  const defaultUploadsDir = isServerless ? path.join('/tmp', 'helpdesk-uploads') : path.join(ROOT_DIR, 'uploads');

  const dataDir = overrides.dataDir || process.env.HELPDESK_DATA_DIR || defaultDataDir;
  const uploadsDir = overrides.uploadsDir || process.env.HELPDESK_UPLOADS_DIR || defaultUploadsDir;

  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3000),
    host: overrides.host || process.env.HOST || '127.0.0.1',
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    dataDir,
    dbPath: overrides.dbPath || path.join(dataDir, 'helpdesk.sqlite'),
    uploadsDir,
    sessionCookieName: 'hd_session',
    sessionSecret: resolveSessionSecret(overrides),
    cookieSecure: Boolean(overrides.cookieSecure ?? process.env.VERCEL === '1'),
    sessionTtlMs: 1000 * 60 * 60 * 24, // 24 hours (browser session cookie when remember=false)
    rememberSessionTtlMs: 1000 * 60 * 60 * 24 * 30, // 30 days (when remember=true)
    captchaSecret: resolveCaptchaSecret(overrides),
    captchaTtlMs: 1000 * 60 * 10, // 10 minutes
    passwordResetTtlMs: 1000 * 60 * 15, // 15 minutes
    allowDemoPasswordReset:
      overrides.allowDemoPasswordReset ??
      (process.env.ALLOW_DEMO_PASSWORD_RESET !== 'false' && !process.env.SMTP_HOST),
    maxJsonBodyBytes: 1024 * 1024, // 1 MB
    maxUploadBytes: 5 * 1024 * 1024, // 5 MB per file
    maxMultipartBodyBytes: 6 * 1024 * 1024, // 6 MB total request cap
    allowedExtensions: new Set([
      '.png',
      '.jpg',
      '.jpeg',
      '.gif',
      '.webp',
      '.pdf',
      '.txt',
      '.csv',
      '.doc',
      '.docx',
    ]),
    allowedMimeByExtension: {
      '.png': ['image/png'],
      '.jpg': ['image/jpeg'],
      '.jpeg': ['image/jpeg'],
      '.gif': ['image/gif'],
      '.webp': ['image/webp'],
      '.pdf': ['application/pdf'],
      '.txt': ['text/plain'],
      '.csv': ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
      '.doc': ['application/msword', 'application/octet-stream'],
      '.docx': [
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/zip',
        'application/octet-stream',
      ],
    },
    inlineSafeExtensions: new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']),
  };
}

module.exports = { createConfig };
