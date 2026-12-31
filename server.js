'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createConfig } = require('./src/config');
const { openDatabase } = require('./src/db');
const { seedIfEmpty } = require('./src/seed');
const { handleApiRequest, getAuthenticatedUser } = require('./src/api');
const { dashboardPathForRole } = require('./src/rules');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const PAGE_ALIASES = {
  '/login': 'login.html',
  '/register': 'register.html',
  '/requester-dashboard': 'requester-dashboard.html',
  '/create-ticket': 'create-ticket.html',
  '/agent-dashboard': 'agent-dashboard.html',
  '/ticket-details': 'ticket-details.html',
  '/admin-dashboard': 'admin-dashboard.html',
  '/settings': 'settings.html',
};

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
}

function createApp(overrides = {}) {
  const config = createConfig(overrides);
  const db = openDatabase(config);
  if (overrides.seed !== false) {
    seedIfEmpty(db, config);
  }

  const publicRoot = path.resolve(config.publicDir);

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res);

    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, url, db, config);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === '/') {
      const auth = getAuthenticatedUser(req, db, config);
      if (auth) {
        res.writeHead(302, { Location: dashboardPathForRole(auth.user.role) });
        res.end();
        return;
      }
      const indexPath = path.join(publicRoot, 'index.html');
      fs.stat(indexPath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(302, { Location: '/login.html' });
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(indexPath).pipe(res);
      });
      return;
    }

    const mapped = PAGE_ALIASES[url.pathname] || url.pathname.replace(/^\/+/, '');
    let decoded;
    try {
      decoded = decodeURIComponent(mapped);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const filePath = path.resolve(publicRoot, decoded);
    if (!filePath.startsWith(publicRoot + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>404 - HelpDesk Pro</title><link rel="stylesheet" href="/css/styles.css"></head><body class="auth-body"><main class="auth-card"><h1>Page not found</h1><p class="muted">The page you requested does not exist.</p><a class="btn btn-primary" href="/">Return to HelpDesk Pro</a></main></body></html>');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });
  });

  return { server, db, config };
}

if (require.main === module) {
  const { server, config } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`HelpDesk Pro server running at http://${config.host}:${config.port}`);
    console.log('Demo accounts (password: HelpDesk@123):');
    console.log('  Requester:  arun@helpdesk.local');
    console.log('  Agent:      priya@helpdesk.local');
    console.log('  Team Lead:  karthik@helpdesk.local');
    console.log('  Admin:      admin@helpdesk.local');
  });
}

let defaultApp = null;

function handler(req, res) {
  if (!defaultApp) {
    defaultApp = createApp();
  }
  defaultApp.server.emit('request', req, res);
}

handler.createApp = createApp;

module.exports = handler;
