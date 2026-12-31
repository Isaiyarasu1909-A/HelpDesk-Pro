'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  ROLES,
  STATUSES,
  PRIORITIES,
  ROLE_LABELS,
  isStaff,
  isManager,
  isAdmin,
  dashboardPathForRole,
  canViewTicket,
  canCommentOnTicket,
  canUploadAttachment,
  canAssignTicket,
  canSetPriority,
  getAllowedTransitionsForUser,
  validateTransition,
  computeDueAt,
} = require('./rules');
const {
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
  validateAttachment,
  escapeCsvCell,
  validateOriginIfPresent,
  normalizeEmail,
  isValidEmail,
} = require('./security');
const { parseMultipartBuffer, readBodyBuffer } = require('./multipart');
const {
  withTransaction,
  allocateTicketNumber,
  getSlaHours,
  getAllSlaRules,
  getSlaMap,
  recalculateDueDatesForPriority,
  createAuditLog,
  createNotification,
  notifyManagers,
  enrichTicketRow,
  TICKET_SELECT_SQL,
  findTicketByIdentifier,
} = require('./db');

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

async function readJsonBody(req, maxBytes) {
  const raw = await readBodyBuffer(req, maxBytes);
  if (raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(new Error('JSON request body must be an object.'), { statusCode: 400 });
    }
    return parsed;
  } catch (err) {
    if (err.statusCode) throw err;
    throw Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 });
  }
}

function publicUser(row) {
  if (!row) return null;
  return {
    user_id: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    role_label: ROLE_LABELS[row.role] || row.role,
    theme: row.theme === 'dark' ? 'dark' : 'light',
    auto_tour: row.auto_tour !== undefined ? Boolean(row.auto_tour) : true,
    created_at: row.created_at,
    dashboard_url: dashboardPathForRole(row.role),
  };
}

function getAuthenticatedUser(req, db, config) {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies[config.sessionCookieName] || null;
  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }
  }
  if (!token) return null;

  const tokenHash = hashToken(token);

  // Fast path: signed stateless session token (works consistently across serverless instances)
  if (token.startsWith('hd1.')) {
    const payload = verifySignedSessionToken(config.sessionSecret, token);
    if (!payload) return null;

    const revoked = db.prepare('SELECT sid FROM revoked_sessions WHERE sid = ?').get(payload.sid);
    if (revoked) return null;

    const userRow = db.prepare('SELECT user_id, name, email, role, theme, auto_tour, password_hash, created_at FROM users WHERE user_id = ?').get(payload.uid);
    if (userRow) {
      if (passwordVersion(userRow.password_hash) !== payload.pv) return null;
      return { user: publicUser(userRow), tokenHash, sid: payload.sid, exp: payload.exp };
    }

    // Only allow fallback identity when running on serverless ephemeral storage
    if (process.env.VERCEL === '1') {
      return {
        user: publicUser({
          user_id: payload.uid,
          name: payload.name,
          email: payload.email,
          role: payload.role,
          created_at: new Date().toISOString(),
        }),
        tokenHash,
        sid: payload.sid,
        exp: payload.exp,
      };
    }
    return null;
  }

  // Fallback for legacy opaque DB session tokens
  const row = db.prepare(`
    SELECT s.session_id, s.expires_at, u.user_id, u.name, u.email, u.role, u.theme, u.auto_tour, u.created_at
    FROM sessions s
    JOIN users u ON u.user_id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE session_id = ?').run(row.session_id);
    return null;
  }
  return { user: publicUser(row), tokenHash, sid: null, exp: Date.parse(row.expires_at) };
}

function createSession(db, userRow, config, remember = false) {
  const sid = generateSessionToken().slice(0, 32);
  const now = new Date();
  const ttlMs = remember ? config.rememberSessionTtlMs : config.sessionTtlMs;
  const expMs = now.getTime() + ttlMs;
  const expiresAt = new Date(expMs).toISOString();
  const token = createSignedSessionToken(config.sessionSecret, {
    sid,
    user_id: userRow.user_id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
    exp: expMs,
    pv: passwordVersion(userRow.password_hash),
  });
  const tokenHash = hashToken(token);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userRow.user_id, expiresAt, now.toISOString());
  const maxAgeSeconds = remember ? Math.floor(ttlMs / 1000) : null;
  return {
    token,
    cookie: buildSessionCookie(config.sessionCookieName, token, maxAgeSeconds, config.cookieSecure),
  };
}

function saveAttachmentFile(fileMeta, fileData, config) {
  const storedName = `${crypto.randomUUID()}${fileMeta.ext}`;
  const uploadsRoot = path.resolve(config.uploadsDir);
  const targetPath = path.resolve(uploadsRoot, storedName);
  if (!targetPath.startsWith(uploadsRoot + path.sep)) {
    throw Object.assign(new Error('Invalid attachment storage path.'), { statusCode: 400 });
  }
  fs.mkdirSync(uploadsRoot, { recursive: true });
  fs.writeFileSync(targetPath, fileData);
  return { storedName, targetPath };
}

function buildTicketQuery(user, params) {
  const conditions = [];
  const args = [];

  if (user.role === 'requester') {
    conditions.push('t.user_id = ?');
    args.push(user.user_id);
  } else if (user.role === 'agent') {
    conditions.push('(t.assigned_agent_id = ? OR t.user_id = ?)');
    args.push(user.user_id, user.user_id);
  }

  const scope = (params.get('scope') || '').trim().toLowerCase();
  if (scope === 'mine') {
    conditions.push('t.user_id = ?');
    args.push(user.user_id);
  } else if (scope === 'assigned') {
    conditions.push('t.assigned_agent_id = ?');
    args.push(user.user_id);
  }

  const q = (params.get('q') || '').trim();
  if (q) {
    const like = `%${q}%`;
    conditions.push(
      '(t.ticket_number LIKE ? OR t.subject LIKE ? OR t.description LIKE ? OR t.category LIKE ? OR u.name LIKE ? OR COALESCE(a.name, \'\') LIKE ?)'
    );
    args.push(like, like, like, like, like, like);
  }

  const ticketNumber = (params.get('ticket_number') || '').trim();
  if (ticketNumber) {
    conditions.push('UPPER(t.ticket_number) LIKE UPPER(?)');
    args.push(`%${ticketNumber}%`);
  }

  const category = (params.get('category') || '').trim();
  if (category && category.toLowerCase() !== 'all') {
    conditions.push('t.category = ?');
    args.push(category);
  }

  const priority = (params.get('priority') || '').trim();
  if (priority && priority.toLowerCase() !== 'all') {
    conditions.push('t.priority = ?');
    args.push(priority);
  }

  const status = (params.get('status') || '').trim();
  if (status && status.toLowerCase() !== 'all') {
    conditions.push('t.status = ?');
    args.push(status);
  }

  const agentIdParam = (params.get('agent_id') || '').trim();
  if (agentIdParam && agentIdParam.toLowerCase() !== 'all') {
    if (agentIdParam.toLowerCase() === 'unassigned') {
      conditions.push('t.assigned_agent_id IS NULL');
    } else if (/^\d+$/.test(agentIdParam)) {
      conditions.push('t.assigned_agent_id = ?');
      args.push(Number(agentIdParam));
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return {
    sql: `${TICKET_SELECT_SQL} ${whereClause} ORDER BY t.updated_at DESC, t.ticket_id DESC`,
    args,
  };
}

function listFilteredTickets(db, user, params) {
  const { sql, args } = buildTicketQuery(user, params);
  const slaMap = getSlaMap(db);
  const nowMs = Date.now();
  let rows = db.prepare(sql).all(...args).map((r) => enrichTicketRow(r, slaMap, nowMs));

  const overdueParam = (params.get('overdue') || '').trim().toLowerCase();
  if (overdueParam === 'true' || overdueParam === '1') {
    rows = rows.filter((t) => t.is_overdue);
  }
  return rows;
}

function getTicketDetailsPayload(db, user, ticketRow) {
  const slaMap = getSlaMap(db);
  const ticket = enrichTicketRow(ticketRow, slaMap);

  const messages = db.prepare(`
    SELECT m.message_id, m.ticket_id, m.sender_id, u.name AS sender_name, u.role AS sender_role,
           m.message, m.is_resolution_note, m.created_at
    FROM messages m
    JOIN users u ON u.user_id = m.sender_id
    WHERE m.ticket_id = ?
    ORDER BY m.created_at ASC, m.message_id ASC
  `).all(ticketRow.ticket_id).map((m) => ({
    ...m,
    is_resolution_note: Boolean(m.is_resolution_note),
    sender_role_label: ROLE_LABELS[m.sender_role] || m.sender_role,
  }));

  const attachments = db.prepare(`
    SELECT att.attachment_id, att.ticket_id, att.uploaded_by, u.name AS uploader_name,
           att.file_name, att.mime_type, att.file_size, att.created_at
    FROM attachments att
    JOIN users u ON u.user_id = att.uploaded_by
    WHERE att.ticket_id = ?
    ORDER BY att.created_at ASC, att.attachment_id ASC
  `).all(ticketRow.ticket_id).map((att) => ({
    ...att,
    download_url: `/api/attachments/${att.attachment_id}/download`,
  }));

  const assignments = db.prepare(`
    SELECT asg.assignment_id, asg.ticket_id, asg.agent_id,
           ag.name AS agent_name, asg.assigned_by, ab.name AS assigned_by_name,
           asg.note, asg.assigned_at
    FROM assignments asg
    LEFT JOIN users ag ON ag.user_id = asg.agent_id
    JOIN users ab ON ab.user_id = asg.assigned_by
    WHERE asg.ticket_id = ?
    ORDER BY asg.assigned_at DESC, asg.assignment_id DESC
  `).all(ticketRow.ticket_id);

  const statusHistory = db.prepare(`
    SELECT sh.history_id, sh.ticket_id, sh.old_status, sh.new_status,
           sh.changed_by, u.name AS changed_by_name, u.role AS changed_by_role,
           sh.note, sh.changed_at
    FROM status_history sh
    JOIN users u ON u.user_id = sh.changed_by
    WHERE sh.ticket_id = ?
    ORDER BY sh.changed_at DESC, sh.history_id DESC
  `).all(ticketRow.ticket_id).map((sh) => ({
    ...sh,
    changed_by_role_label: ROLE_LABELS[sh.changed_by_role] || sh.changed_by_role,
  }));

  const auditLogs = db.prepare(`
    SELECT audit_id, ticket_id, ticket_number, actor_id, actor_name, actor_role, action, details, created_at
    FROM audit_logs
    WHERE ticket_id = ?
    ORDER BY created_at DESC, audit_id DESC
  `).all(ticketRow.ticket_id);

  const feedback = db.prepare(`
    SELECT f.feedback_id, f.ticket_id, f.user_id, u.name AS user_name, f.rating, f.comment, f.created_at
    FROM feedback f
    JOIN users u ON u.user_id = f.user_id
    WHERE f.ticket_id = ?
  `).get(ticketRow.ticket_id) || null;

  return {
    ticket,
    messages,
    attachments,
    assignments,
    status_history: statusHistory,
    audit_logs: auditLogs,
    feedback,
    permissions: {
      can_assign: canAssignTicket(user) && ticket.status !== 'Resolved',
      can_set_priority: canSetPriority(user, ticketRow),
      can_comment: canCommentOnTicket(user, ticketRow),
      can_upload: canUploadAttachment(user, ticketRow),
      can_add_resolution_note: isStaff(user.role) && canViewTicket(user, ticketRow),
      can_submit_feedback: user.user_id === ticket.user_id && ticket.status === 'Resolved' && !feedback,
      allowed_transitions: getAllowedTransitionsForUser(user, ticketRow),
    },
  };
}

async function handleApiRequest(req, res, url, db, config) {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  // Reject cross-origin state changes (defense in depth alongside SameSite=Lax)
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !validateOriginIfPresent(req)) {
    return sendError(res, 403, 'Cross-origin request blocked.');
  }

  try {
    // ── Public Auth Routes ──────────────────────────────────────────────
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'HelpDesk Pro' });
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const name = String(body.name || '').trim();
      const email = normalizeEmail(body.email);
      const password = String(body.password || '');

      if (name.length < 2 || name.length > 100) {
        return sendError(res, 400, 'Full name must be between 2 and 100 characters.');
      }
      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Please enter a valid email address.');
      }
      if (password.length < 8 || password.length > 128) {
        return sendError(res, 400, 'Password must be at least 8 characters long.');
      }

      const existing = db.prepare('SELECT user_id FROM users WHERE email = ?').get(email);
      if (existing) {
        return sendError(res, 409, 'An account with this email already exists.');
      }

      const now = new Date().toISOString();
      const passwordHash = hashPassword(password);
      // Self-registration always receives lowest-privilege requester role.
      const userId = Number(
        db.prepare(`
          INSERT INTO users (name, email, password_hash, role, created_at)
          VALUES (?, ?, ?, 'requester', ?)
        `).run(name, email, passwordHash, now).lastInsertRowid
      );

      const newUserRow = db.prepare('SELECT user_id, name, email, role, password_hash, created_at FROM users WHERE user_id = ?').get(userId);
      const newUser = publicUser(newUserRow);
      createAuditLog(db, {
        actor: newUser,
        action: 'USER_REGISTERED',
        details: `Registered new requester account (${email}).`,
        createdAt: now,
      });

      const session = createSession(db, newUserRow, config);
      return sendJson(res, 201, { user: newUser }, { 'Set-Cookie': session.cookie });
    }

    if (pathname === '/api/auth/captcha' && method === 'GET') {
      const captcha = createMathCaptcha(config.captchaSecret, config.captchaTtlMs);
      return sendJson(res, 200, captcha);
    }

    if (pathname === '/api/auth/forgot-password' && method === 'POST') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const email = normalizeEmail(body.email);
      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Please enter a valid registered email address.');
      }

      const userRow = db.prepare('SELECT user_id, name, email, role FROM users WHERE email = ?').get(email);
      let demoCode = null;
      if (userRow) {
        const now = new Date();
        const code = generateResetCode();
        const expiresAt = new Date(now.getTime() + config.passwordResetTtlMs).toISOString();
        withTransaction(db, () => {
          db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
            .run(now.toISOString(), userRow.user_id);
          db.prepare(`
            INSERT INTO password_resets (user_id, token_hash, attempts, expires_at, created_at)
            VALUES (?, ?, 0, ?, ?)
          `).run(userRow.user_id, hashToken(code), expiresAt, now.toISOString());
          createAuditLog(db, {
            actor: publicUser(userRow),
            action: 'PASSWORD_RESET_REQUESTED',
            details: `Password reset code requested for ${email}.`,
            createdAt: now.toISOString(),
          });
        });
        if (config.allowDemoPasswordReset) {
          demoCode = code;
        }
      }

      return sendJson(res, 200, {
        ok: true,
        message: 'If an account matches that email, a 6-digit verification code has been generated (valid for 15 minutes).',
        demo_mode: config.allowDemoPasswordReset,
        ...(demoCode ? { demo_reset_code: demoCode } : {}),
      });
    }

    if (pathname === '/api/auth/reset-password' && method === 'POST') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const email = normalizeEmail(body.email);
      const code = String(body.code || '').trim();
      const newPassword = String(body.new_password || '');

      if (!isValidEmail(email)) {
        return sendError(res, 400, 'Please enter a valid email address.');
      }
      if (!/^\d{6}$/.test(code)) {
        return sendError(res, 400, 'Please enter the 6-digit verification code.');
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        return sendError(res, 400, 'New password must be at least 8 characters long.');
      }

      const userRow = db.prepare('SELECT user_id, name, email, role FROM users WHERE email = ?').get(email);
      if (!userRow) {
        return sendError(res, 400, 'Invalid or expired verification code.');
      }

      const resetRow = db.prepare(`
        SELECT * FROM password_resets
        WHERE user_id = ? AND used_at IS NULL
        ORDER BY reset_id DESC
        LIMIT 1
      `).get(userRow.user_id);

      if (!resetRow || Date.parse(resetRow.expires_at) <= Date.now() || Number(resetRow.attempts) >= 5) {
        return sendError(res, 400, 'Verification code has expired or reached max attempts. Please request a new code.');
      }

      if (!verifyTokenHashEqual(code, resetRow.token_hash)) {
        db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE reset_id = ?').run(resetRow.reset_id);
        return sendError(res, 400, 'Invalid verification code. Please double-check and try again.');
      }

      const now = new Date().toISOString();
      const newHash = hashPassword(newPassword);
      withTransaction(db, () => {
        db.prepare('UPDATE users SET password_hash = ? WHERE user_id = ?').run(newHash, userRow.user_id);
        db.prepare('UPDATE password_resets SET used_at = ? WHERE reset_id = ?').run(now, resetRow.reset_id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userRow.user_id);
        createAuditLog(db, {
          actor: publicUser(userRow),
          action: 'PASSWORD_RESET_COMPLETED',
          details: `Password reset completed and active sessions revoked (${email}).`,
          createdAt: now,
        });
      });

      return sendJson(res, 200, {
        ok: true,
        message: 'Password updated successfully. You can now sign in with your new password.',
      });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const email = normalizeEmail(body.email);
      const password = String(body.password || '');
      const remember = Boolean(body.remember);

      if (!email || !password) {
        return sendError(res, 400, 'Email and password are required.');
      }

      const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        return sendError(res, 401, 'Invalid email or password.');
      }

      const session = createSession(db, userRow, config, remember);
      const user = publicUser(userRow);
      createAuditLog(db, {
        actor: user,
        action: 'USER_LOGIN',
        details: `Signed in (${user.email})${remember ? ' [remember me]' : ''}.`,
      });

      return sendJson(res, 200, { user }, { 'Set-Cookie': session.cookie });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const auth = getAuthenticatedUser(req, db, config);
      if (auth) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(auth.tokenHash);
        if (auth.sid) {
          db.prepare('INSERT OR IGNORE INTO revoked_sessions (sid, expires_at) VALUES (?, ?)')
            .run(auth.sid, new Date(auth.exp || Date.now() + config.sessionTtlMs).toISOString());
        }
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie(config.sessionCookieName, config.cookieSecure) });
    }

    // ── Authenticated Session Check ─────────────────────────────────────
    const auth = getAuthenticatedUser(req, db, config);
    if (!auth) {
      return sendError(res, 401, 'Authentication required. Please sign in.');
    }
    const user = auth.user;

    if (pathname === '/api/auth/me' && method === 'GET') {
      const unread = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(user.user_id).cnt;
      return sendJson(res, 200, { user, unread_notifications: Number(unread) });
    }

    if (pathname === '/api/auth/profile' && method === 'PUT') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 100) {
        return sendError(res, 400, 'Display name must be between 2 and 100 characters.');
      }

      db.prepare('UPDATE users SET name = ? WHERE user_id = ?').run(name, user.user_id);
      const updatedRow = db.prepare('SELECT user_id, name, email, role, theme, auto_tour, password_hash, created_at FROM users WHERE user_id = ?').get(user.user_id);
      const updatedUser = publicUser(updatedRow);
      createAuditLog(db, {
        actor: updatedUser,
        action: 'PROFILE_UPDATED',
        details: `Updated display name to "${name}".`,
      });
      const refreshedSession = createSession(db, updatedRow, config, false);
      return sendJson(res, 200, { user: updatedUser }, { 'Set-Cookie': refreshedSession.cookie });
    }

    if (pathname === '/api/auth/preferences' && method === 'PUT') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const currentRow = db.prepare('SELECT user_id, name, email, role, theme, auto_tour, created_at FROM users WHERE user_id = ?').get(user.user_id);
      if (!currentRow) return sendError(res, 404, 'User not found.');

      let theme = currentRow.theme === 'dark' ? 'dark' : 'light';
      if (body.theme !== undefined) {
        const requestedTheme = String(body.theme).trim().toLowerCase();
        if (requestedTheme !== 'light' && requestedTheme !== 'dark') {
          return sendError(res, 400, 'Theme must be "light" or "dark".');
        }
        theme = requestedTheme;
      }

      let autoTour = currentRow.auto_tour ? 1 : 0;
      if (body.auto_tour !== undefined) {
        autoTour = body.auto_tour ? 1 : 0;
      }

      db.prepare('UPDATE users SET theme = ?, auto_tour = ? WHERE user_id = ?').run(theme, autoTour, user.user_id);
      const updatedUser = publicUser(
        db.prepare('SELECT user_id, name, email, role, theme, auto_tour, created_at FROM users WHERE user_id = ?').get(user.user_id)
      );
      return sendJson(res, 200, { user: updatedUser });
    }

    if (pathname === '/api/auth/password' && method === 'PUT') {
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');

      if (!currentPassword || !newPassword) {
        return sendError(res, 400, 'Current password and new password are required.');
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        return sendError(res, 400, 'New password must be at least 8 characters long.');
      }

      const fullRow = db.prepare('SELECT * FROM users WHERE user_id = ?').get(user.user_id);
      if (!fullRow || !verifyPassword(currentPassword, fullRow.password_hash)) {
        return sendError(res, 400, 'Current password is incorrect.');
      }

      const newHash = hashPassword(newPassword);
      withTransaction(db, () => {
        db.prepare('UPDATE users SET password_hash = ? WHERE user_id = ?').run(newHash, user.user_id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.user_id);
        createAuditLog(db, {
          actor: user,
          action: 'PASSWORD_CHANGED',
          details: 'User changed account password from Settings.',
        });
      });

      const refreshedRow = db.prepare('SELECT * FROM users WHERE user_id = ?').get(user.user_id);
      const session = createSession(db, refreshedRow, config, false);
      return sendJson(
        res,
        200,
        { ok: true, message: 'Password updated successfully.' },
        { 'Set-Cookie': session.cookie }
      );
    }

    // ── Categories ──────────────────────────────────────────────────────
    if (pathname === '/api/categories' && method === 'GET') {
      const includeInactive = url.searchParams.get('all') === '1' && isAdmin(user.role);
      const categories = includeInactive
        ? db.prepare(`
            SELECT c.*, (SELECT COUNT(*) FROM tickets t WHERE t.category = c.name) AS ticket_count
            FROM categories c ORDER BY c.name ASC
          `).all()
        : db.prepare(`
            SELECT category_id, name, description, is_active, created_at
            FROM categories WHERE is_active = 1 ORDER BY name ASC
          `).all();
      return sendJson(res, 200, { categories: categories.map((c) => ({ ...c, is_active: Boolean(c.is_active) })) });
    }

    if (pathname === '/api/categories' && method === 'POST') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can create categories.');
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const name = String(body.name || '').trim();
      const description = String(body.description || '').trim().slice(0, 255);
      if (name.length < 2 || name.length > 100) {
        return sendError(res, 400, 'Category name must be between 2 and 100 characters.');
      }
      const dup = db.prepare('SELECT category_id FROM categories WHERE name = ?').get(name);
      if (dup) return sendError(res, 409, 'A category with that name already exists.');

      const now = new Date().toISOString();
      const id = Number(
        db.prepare('INSERT INTO categories (name, description, is_active, created_at) VALUES (?, ?, 1, ?)')
          .run(name, description, now).lastInsertRowid
      );
      createAuditLog(db, { actor: user, action: 'CATEGORY_CREATED', details: `Created category "${name}".`, createdAt: now });
      return sendJson(res, 201, {
        category: { category_id: id, name, description, is_active: true, created_at: now, ticket_count: 0 },
      });
    }

    const catMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (catMatch && method === 'PUT') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can update categories.');
      const catId = Number(catMatch[1]);
      const existing = db.prepare('SELECT * FROM categories WHERE category_id = ?').get(catId);
      if (!existing) return sendError(res, 404, 'Category not found.');

      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      const description = body.description !== undefined ? String(body.description).trim().slice(0, 255) : existing.description;
      const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

      if (name.length < 2 || name.length > 100) {
        return sendError(res, 400, 'Category name must be between 2 and 100 characters.');
      }
      const dup = db.prepare('SELECT category_id FROM categories WHERE name = ? AND category_id != ?').get(name, catId);
      if (dup) return sendError(res, 409, 'Another category already uses that name.');

      withTransaction(db, () => {
        db.prepare('UPDATE categories SET name = ?, description = ?, is_active = ? WHERE category_id = ?')
          .run(name, description, isActive, catId);
        if (name !== existing.name) {
          db.prepare('UPDATE tickets SET category = ? WHERE category = ?').run(name, existing.name);
        }
        createAuditLog(db, {
          actor: user,
          action: 'CATEGORY_UPDATED',
          details: `Updated category "${existing.name}" -> "${name}" (active: ${Boolean(isActive)}).`,
        });
      });

      return sendJson(res, 200, {
        category: { category_id: catId, name, description, is_active: Boolean(isActive) },
      });
    }

    if (catMatch && method === 'DELETE') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can delete categories.');
      const catId = Number(catMatch[1]);
      const existing = db.prepare('SELECT * FROM categories WHERE category_id = ?').get(catId);
      if (!existing) return sendError(res, 404, 'Category not found.');
      const used = db.prepare('SELECT COUNT(*) AS cnt FROM tickets WHERE category = ?').get(existing.name).cnt;
      if (used > 0) {
        return sendError(res, 409, `Cannot delete "${existing.name}" because ${used} ticket(s) use it. Disable it instead.`);
      }
      db.prepare('DELETE FROM categories WHERE category_id = ?').run(catId);
      createAuditLog(db, { actor: user, action: 'CATEGORY_DELETED', details: `Deleted category "${existing.name}".` });
      return sendJson(res, 200, { ok: true });
    }

    // ── SLA Rules ───────────────────────────────────────────────────────
    if (pathname === '/api/sla-rules' && method === 'GET') {
      if (!isManager(user.role)) return sendError(res, 403, 'Only team leads and administrators can view SLA rules.');
      return sendJson(res, 200, { sla_rules: getAllSlaRules(db) });
    }

    const slaMatch = pathname.match(/^\/api\/sla-rules\/([A-Za-z]+)$/);
    if (slaMatch && method === 'PUT') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can modify SLA rules.');
      const priority = PRIORITIES.find((p) => p.toLowerCase() === slaMatch[1].toLowerCase());
      if (!priority) return sendError(res, 400, `Invalid priority. Allowed: ${PRIORITIES.join(', ')}.`);
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const deadlineHours = Number(body.deadline_hours);
      if (!Number.isInteger(deadlineHours) || deadlineHours < 1 || deadlineHours > 720) {
        return sendError(res, 400, 'Deadline hours must be an integer between 1 and 720.');
      }

      const now = new Date().toISOString();
      withTransaction(db, () => {
        db.prepare('UPDATE sla_rules SET deadline_hours = ?, updated_at = ? WHERE priority = ?')
          .run(deadlineHours, now, priority);
        recalculateDueDatesForPriority(db, priority, deadlineHours);
        createAuditLog(db, {
          actor: user,
          action: 'SLA_UPDATED',
          details: `Updated ${priority} priority SLA deadline to ${deadlineHours} hour(s).`,
          createdAt: now,
        });
      });

      return sendJson(res, 200, { sla_rules: getAllSlaRules(db) });
    }

    // ── Staff / Agents & Admin Users ────────────────────────────────────
    if (pathname === '/api/agents' && method === 'GET') {
      if (!isManager(user.role)) return sendError(res, 403, 'Only team leads and administrators can list support staff.');
      const agents = db.prepare(`
        SELECT user_id, name, email, role, created_at
        FROM users
        WHERE role IN ('agent', 'team_lead', 'admin')
        ORDER BY CASE role WHEN 'agent' THEN 1 WHEN 'team_lead' THEN 2 ELSE 3 END, name ASC
      `).all().map((a) => ({
        ...a,
        role_label: ROLE_LABELS[a.role] || a.role,
      }));
      return sendJson(res, 200, { agents });
    }

    if (pathname === '/api/users' && method === 'GET') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can view all user accounts.');
      const users = db.prepare(`
        SELECT u.user_id, u.name, u.email, u.role, u.created_at,
          (SELECT COUNT(*) FROM tickets t WHERE t.user_id = u.user_id) AS created_count,
          (SELECT COUNT(*) FROM tickets t WHERE t.assigned_agent_id = u.user_id AND t.status != 'Resolved') AS active_assigned_count
        FROM users u
        ORDER BY u.user_id ASC
      `).all().map((u) => ({
        ...u,
        role_label: ROLE_LABELS[u.role] || u.role,
      }));
      return sendJson(res, 200, { users });
    }

    if (pathname === '/api/users' && method === 'POST') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can create user accounts.');
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const name = String(body.name || '').trim();
      const email = normalizeEmail(body.email);
      const password = String(body.password || '');
      const role = String(body.role || 'requester').trim();

      if (name.length < 2 || name.length > 100) return sendError(res, 400, 'Name must be between 2 and 100 characters.');
      if (!isValidEmail(email)) return sendError(res, 400, 'Please enter a valid email address.');
      if (password.length < 8 || password.length > 128) return sendError(res, 400, 'Password must be at least 8 characters long.');
      if (!ROLES.includes(role)) return sendError(res, 400, `Invalid role. Allowed: ${ROLES.join(', ')}.`);

      if (db.prepare('SELECT user_id FROM users WHERE email = ?').get(email)) {
        return sendError(res, 409, 'An account with this email already exists.');
      }

      const now = new Date().toISOString();
      const newId = Number(
        db.prepare('INSERT INTO users (name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(name, email, hashPassword(password), role, now).lastInsertRowid
      );
      const created = publicUser(db.prepare('SELECT user_id, name, email, role, created_at FROM users WHERE user_id = ?').get(newId));
      createAuditLog(db, {
        actor: user,
        action: 'USER_CREATED',
        details: `Created account "${name}" (${email}) with role "${role}".`,
        createdAt: now,
      });
      return sendJson(res, 201, { user: created });
    }

    const userRoleMatch = pathname.match(/^\/api\/users\/(\d+)\/role$/);
    if (userRoleMatch && method === 'PUT') {
      if (!isAdmin(user.role)) return sendError(res, 403, 'Only administrators can change user roles.');
      const targetId = Number(userRoleMatch[1]);
      const target = db.prepare('SELECT * FROM users WHERE user_id = ?').get(targetId);
      if (!target) return sendError(res, 404, 'User not found.');
      const body = await readJsonBody(req, config.maxJsonBodyBytes);
      const role = String(body.role || '').trim();
      if (!ROLES.includes(role)) return sendError(res, 400, `Invalid role. Allowed: ${ROLES.join(', ')}.`);
      if (targetId === user.user_id && role !== 'admin') {
        return sendError(res, 400, 'You cannot remove your own Administrator role.');
      }

      db.prepare('UPDATE users SET role = ? WHERE user_id = ?').run(role, targetId);
      createAuditLog(db, {
        actor: user,
        action: 'USER_ROLE_CHANGED',
        details: `Changed role of ${target.name} (${target.email}) from "${target.role}" to "${role}".`,
      });
      return sendJson(res, 200, {
        user: publicUser(db.prepare('SELECT user_id, name, email, role, created_at FROM users WHERE user_id = ?').get(targetId)),
      });
    }

    // ── Notifications ───────────────────────────────────────────────────
    if (pathname === '/api/notifications' && method === 'GET') {
      const notifications = db.prepare(`
        SELECT notification_id, user_id, ticket_id, ticket_number, title, message, is_read, created_at
        FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC, notification_id DESC
        LIMIT 30
      `).all(user.user_id).map((n) => ({ ...n, is_read: Boolean(n.is_read) }));
      const unreadCount = notifications.filter((n) => !n.is_read).length;
      return sendJson(res, 200, { notifications, unread_count: unreadCount });
    }

    if (pathname === '/api/notifications/read-all' && method === 'PUT') {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.user_id);
      return sendJson(res, 200, { ok: true });
    }

    const notifMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
    if (notifMatch && method === 'PUT') {
      const notifId = Number(notifMatch[1]);
      db.prepare('UPDATE notifications SET is_read = 1 WHERE notification_id = ? AND user_id = ?').run(notifId, user.user_id);
      return sendJson(res, 200, { ok: true });
    }

    // ── Audit Logs ──────────────────────────────────────────────────────
    if (pathname === '/api/audit-logs' && method === 'GET') {
      if (!isManager(user.role)) return sendError(res, 403, 'Only team leads and administrators can view the global audit trail.');
      const q = (url.searchParams.get('q') || '').trim();
      const action = (url.searchParams.get('action') || '').trim();
      const clauses = [];
      const args = [];
      if (q) {
        const like = `%${q}%`;
        clauses.push('(COALESCE(ticket_number, \'\') LIKE ? OR COALESCE(actor_name, \'\') LIKE ? OR details LIKE ? OR action LIKE ?)');
        args.push(like, like, like, like);
      }
      if (action && action.toLowerCase() !== 'all') {
        clauses.push('action = ?');
        args.push(action);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const logs = db.prepare(`
        SELECT audit_id, ticket_id, ticket_number, actor_id, actor_name, actor_role, action, details, created_at
        FROM audit_logs
        ${where}
        ORDER BY created_at DESC, audit_id DESC
        LIMIT 200
      `).all(...args);
      return sendJson(res, 200, { audit_logs: logs });
    }

    // ── Dashboard Statistics ────────────────────────────────────────────
    if (pathname === '/api/dashboard' && method === 'GET') {
      const allVisible = listFilteredTickets(db, user, new URLSearchParams());
      const now = Date.now();
      const summary = {
        total: allVisible.length,
        open: 0,
        assigned: 0,
        in_progress: 0,
        waiting: 0,
        resolved: 0,
        pending: 0,
        overdue: 0,
        unassigned: 0,
        avg_rating: null,
        rated_count: 0,
      };

      const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      const byPriority = Object.fromEntries(PRIORITIES.map((p) => [p, 0]));
      const byCategory = {};
      let ratingSum = 0;

      for (const t of allVisible) {
        byStatus[t.status] = (byStatus[t.status] || 0) + 1;
        byPriority[t.priority] = (byPriority[t.priority] || 0) + 1;
        byCategory[t.category] = (byCategory[t.category] || 0) + 1;

        if (t.status === 'Open') summary.open += 1;
        else if (t.status === 'Assigned') summary.assigned += 1;
        else if (t.status === 'In Progress') summary.in_progress += 1;
        else if (t.status === 'Waiting for Requester') summary.waiting += 1;
        else if (t.status === 'Resolved') summary.resolved += 1;

        if (t.status !== 'Resolved') summary.pending += 1;
        if (t.is_overdue) summary.overdue += 1;
        if (!t.assigned_agent_id && t.status !== 'Resolved') summary.unassigned += 1;
        if (t.rating != null) {
          ratingSum += t.rating;
          summary.rated_count += 1;
        }
      }

      if (summary.rated_count > 0) {
        summary.avg_rating = Math.round((ratingSum / summary.rated_count) * 10) / 10;
      }

      const overdueTickets = allVisible
        .filter((t) => t.is_overdue)
        .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))
        .slice(0, 10);

      let workload = [];
      if (isManager(user.role)) {
        const staffRows = db.prepare(`
          SELECT user_id, name, email, role
          FROM users
          WHERE role IN ('agent', 'team_lead', 'admin')
          ORDER BY CASE role WHEN 'agent' THEN 1 WHEN 'team_lead' THEN 2 ELSE 3 END, name ASC
        `).all();

        workload = staffRows.map((member) => {
          const mine = allVisible.filter((t) => t.assigned_agent_id === member.user_id);
          const active = mine.filter((t) => t.status !== 'Resolved');
          return {
            user_id: member.user_id,
            name: member.name,
            email: member.email,
            role: member.role,
            role_label: ROLE_LABELS[member.role] || member.role,
            total_assigned: mine.length,
            active: active.length,
            assigned: active.filter((t) => t.status === 'Assigned').length,
            in_progress: active.filter((t) => t.status === 'In Progress').length,
            waiting: active.filter((t) => t.status === 'Waiting for Requester').length,
            overdue: active.filter((t) => t.is_overdue).length,
            resolved: mine.filter((t) => t.status === 'Resolved').length,
          };
        });
      }

      const unread = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(user.user_id).cnt;

      return sendJson(res, 200, {
        summary,
        by_status: byStatus,
        by_priority: byPriority,
        by_category: byCategory,
        overdue_tickets: overdueTickets,
        workload,
        recent_tickets: allVisible.slice(0, 6),
        unread_notifications: Number(unread),
        generated_at: new Date(now).toISOString(),
      });
    }

    // ── Tickets Export (CSV) ────────────────────────────────────────────
    if (pathname === '/api/tickets/export' && method === 'GET') {
      if (!isManager(user.role)) return sendError(res, 403, 'Only team leads and administrators can export tickets.');
      const tickets = listFilteredTickets(db, user, url.searchParams);
      const headers = [
        'Ticket Number',
        'Subject',
        'Category',
        'Priority',
        'Status',
        'Requester',
        'Assigned Agent',
        'Overdue',
        'Due At',
        'Created At',
        'Resolved At',
        'Rating',
      ];
      const lines = [headers.join(',')];
      for (const t of tickets) {
        lines.push(
          [
            t.ticket_number,
            t.subject,
            t.category,
            t.priority,
            t.status,
            t.requester_name,
            t.agent_name || 'Unassigned',
            t.is_overdue ? 'Yes' : 'No',
            t.due_at,
            t.created_at,
            t.resolved_at || '',
            t.rating ?? '',
          ].map(escapeCsvCell).join(',')
        );
      }
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="helpdesk-tickets.csv"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(lines.join('\r\n'));
      return;
    }

    // ── Tickets List & Search ───────────────────────────────────────────
    if ((pathname === '/api/tickets' || pathname === '/api/tickets/search') && method === 'GET') {
      const tickets = listFilteredTickets(db, user, url.searchParams);
      return sendJson(res, 200, { tickets, count: tickets.length });
    }

    // ── Create Ticket (JSON or multipart/form-data) ─────────────────────
    if (pathname === '/api/tickets' && method === 'POST') {
      const contentType = String(req.headers['content-type'] || '');
      let fields = {};
      let uploadedFiles = [];

      if (contentType.toLowerCase().includes('multipart/form-data')) {
        const raw = await readBodyBuffer(req, config.maxMultipartBodyBytes);
        const parsed = parseMultipartBuffer(raw, contentType);
        fields = parsed.fields;
        uploadedFiles = parsed.files;
      } else {
        fields = await readJsonBody(req, config.maxJsonBodyBytes);
      }

      const category = String(fields.category || '').trim();
      const subject = String(fields.subject || '').trim();
      const description = String(fields.description || '').trim();

      if (!category) return sendError(res, 400, 'Please select a ticket category.');
      const catRow = db.prepare('SELECT name FROM categories WHERE name = ? AND is_active = 1').get(category);
      if (!catRow) return sendError(res, 400, `Unknown or inactive category "${category}".`);

      if (subject.length < 4 || subject.length > 200) {
        return sendError(res, 400, 'Subject must be between 4 and 200 characters.');
      }
      if (description.length < 10 || description.length > 5000) {
        return sendError(res, 400, 'Description must be between 10 and 5000 characters.');
      }

      // Only authorized managers can pick initial priority at creation; requesters default to Medium.
      let priority = 'Medium';
      if (isManager(user.role) && fields.priority) {
        const requested = String(fields.priority).trim();
        if (!PRIORITIES.includes(requested)) {
          return sendError(res, 400, `Invalid priority "${requested}".`);
        }
        priority = requested;
      }

      // Validate attachments before saving anything to disk or DB.
      const validatedFiles = [];
      for (const f of uploadedFiles) {
        const check = validateAttachment(f, config);
        if (!check.ok) return sendError(res, 400, check.error);
        validatedFiles.push({ meta: check, data: f.data });
      }

      const savedPaths = [];
      let createdTicketId;
      let createdTicketNumber;

      try {
        for (const vf of validatedFiles) {
          const saved = saveAttachmentFile(vf.meta, vf.data, config);
          vf.storedName = saved.storedName;
          savedPaths.push(saved.targetPath);
        }

        const now = new Date().toISOString();
        const slaHours = getSlaHours(db, priority);
        const dueAt = computeDueAt(now, slaHours);

        withTransaction(db, () => {
          createdTicketNumber = allocateTicketNumber(db);
          createdTicketId = Number(
            db.prepare(`
              INSERT INTO tickets (
                ticket_number, user_id, assigned_agent_id, category, subject, description,
                priority, status, due_at, created_at, updated_at
              ) VALUES (?, ?, NULL, ?, ?, ?, ?, 'Open', ?, ?, ?)
            `).run(createdTicketNumber, user.user_id, catRow.name, subject, description, priority, dueAt, now, now).lastInsertRowid
          );

          db.prepare(`
            INSERT INTO status_history (ticket_id, old_status, new_status, changed_by, note, changed_at)
            VALUES (?, NULL, 'Open', ?, ?, ?)
          `).run(createdTicketId, user.user_id, 'Ticket submitted by requester', now);

          createAuditLog(db, {
            ticketId: createdTicketId,
            ticketNumber: createdTicketNumber,
            actor: user,
            action: 'TICKET_CREATED',
            details: `Created ticket "${subject}" in "${catRow.name}" (priority: ${priority}).`,
            createdAt: now,
          });

          for (const vf of validatedFiles) {
            db.prepare(`
              INSERT INTO attachments (ticket_id, uploaded_by, file_name, stored_name, file_path, mime_type, file_size, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              createdTicketId,
              user.user_id,
              vf.meta.cleanName,
              vf.storedName,
              vf.storedName,
              vf.meta.mimeType,
              vf.meta.size,
              now
            );

            createAuditLog(db, {
              ticketId: createdTicketId,
              ticketNumber: createdTicketNumber,
              actor: user,
              action: 'ATTACHMENT_UPLOADED',
              details: `Uploaded attachment "${vf.meta.cleanName}" (${vf.meta.size} bytes).`,
              createdAt: now,
            });
          }

          notifyManagers(db, {
            excludeUserId: user.user_id,
            ticketId: createdTicketId,
            ticketNumber: createdTicketNumber,
            title: `New Ticket: ${createdTicketNumber}`,
            message: `${user.name} submitted "${subject}" (${catRow.name}).`,
            createdAt: now,
          });
        });
      } catch (err) {
        for (const p of savedPaths) {
          try { fs.unlinkSync(p); } catch { /* ignore cleanup failure */ }
        }
        throw err;
      }

      const row = findTicketByIdentifier(db, createdTicketId);
      return sendJson(res, 201, getTicketDetailsPayload(db, user, row));
    }

    // ── Download Attachment ─────────────────────────────────────────────
    const attDownloadMatch = pathname.match(/^\/api\/attachments\/(\d+)\/download$/);
    if (attDownloadMatch && method === 'GET') {
      const attId = Number(attDownloadMatch[1]);
      const att = db.prepare('SELECT * FROM attachments WHERE attachment_id = ?').get(attId);
      if (!att) return sendError(res, 404, 'Attachment not found.');
      const ticketRow = findTicketByIdentifier(db, att.ticket_id);
      if (!ticketRow || !canViewTicket(user, ticketRow)) {
        return sendError(res, 403, 'You do not have permission to access this attachment.');
      }

      const uploadsRoot = path.resolve(config.uploadsDir);
      const resolvedPath = path.resolve(uploadsRoot, path.basename(att.stored_name));
      if (!resolvedPath.startsWith(uploadsRoot + path.sep) || !fs.existsSync(resolvedPath)) {
        return sendError(res, 404, 'Attachment file is missing on server.');
      }

      const ext = path.extname(att.file_name).toLowerCase();
      const wantInline = url.searchParams.get('inline') === '1' && config.inlineSafeExtensions.has(ext);
      const safeDownloadName = att.file_name.replace(/[\r\n"\\]/g, '_');
      const data = fs.readFileSync(resolvedPath);

      res.writeHead(200, {
        'Content-Type': att.mime_type || 'application/octet-stream',
        'Content-Length': data.length,
        'Content-Disposition': `${wantInline ? 'inline' : 'attachment'}; filename="${safeDownloadName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      });
      res.end(data);
      return;
    }

    // ── Ticket Detail & Action Routes ───────────────────────────────────
    const ticketMatch = pathname.match(/^\/api\/tickets\/([^/]+?)(?:\/(assign|priority|status|messages|attachments|feedback))?$/);
    if (ticketMatch) {
      const ticketIdent = decodeURIComponent(ticketMatch[1]);
      const action = ticketMatch[2] || null;
      const ticketRow = findTicketByIdentifier(db, ticketIdent);

      if (!ticketRow) {
        return sendError(res, 404, `Ticket "${ticketIdent}" was not found.`);
      }

      // GET /api/tickets/:id
      if (!action && method === 'GET') {
        if (!canViewTicket(user, ticketRow)) {
          return sendError(res, 403, 'You do not have permission to view this ticket.');
        }
        return sendJson(res, 200, getTicketDetailsPayload(db, user, ticketRow));
      }

      // PUT /api/tickets/:id/assign
      if (action === 'assign' && method === 'PUT') {
        if (!canAssignTicket(user)) {
          return sendError(res, 403, 'Only team leads and administrators can assign tickets.');
        }
        if (ticketRow.status === 'Resolved') {
          return sendError(res, 400, 'Cannot reassign a resolved ticket. Reopen it first.');
        }

        const body = await readJsonBody(req, config.maxJsonBodyBytes);
        const note = String(body.note || '').trim().slice(0, 255);
        const rawAgentId = body.agent_id;
        const now = new Date().toISOString();

        if (rawAgentId === null || rawAgentId === '' || rawAgentId === 'unassigned') {
          withTransaction(db, () => {
            const oldStatus = ticketRow.status;
            const nextStatus = oldStatus === 'Assigned' || oldStatus === 'In Progress' || oldStatus === 'Waiting for Requester' ? 'Open' : oldStatus;
            db.prepare('UPDATE tickets SET assigned_agent_id = NULL, status = ?, updated_at = ? WHERE ticket_id = ?')
              .run(nextStatus, now, ticketRow.ticket_id);
            db.prepare('INSERT INTO assignments (ticket_id, agent_id, assigned_by, note, assigned_at) VALUES (?, NULL, ?, ?, ?)')
              .run(ticketRow.ticket_id, user.user_id, note || 'Returned to unassigned queue', now);
            if (nextStatus !== oldStatus) {
              db.prepare('INSERT INTO status_history (ticket_id, old_status, new_status, changed_by, note, changed_at) VALUES (?, ?, ?, ?, ?, ?)')
                .run(ticketRow.ticket_id, oldStatus, nextStatus, user.user_id, note || 'Ticket unassigned', now);
            }
            createAuditLog(db, {
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              actor: user,
              action: 'TICKET_UNASSIGNED',
              details: note || 'Removed assigned support agent and returned ticket to Open.',
              createdAt: now,
            });
          });
          return sendJson(res, 200, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
        }

        const agentId = Number(rawAgentId);
        if (!Number.isInteger(agentId) || agentId <= 0) {
          return sendError(res, 400, 'Please provide a valid support agent ID.');
        }
        const agentRow = db.prepare("SELECT user_id, name, role FROM users WHERE user_id = ? AND role IN ('agent', 'team_lead', 'admin')").get(agentId);
        if (!agentRow) {
          return sendError(res, 400, 'Selected user is not an authorized support agent.');
        }

        const isReassign = Boolean(ticketRow.assigned_agent_id && ticketRow.assigned_agent_id !== agentId);

        withTransaction(db, () => {
          const oldStatus = ticketRow.status;
          const nextStatus = oldStatus === 'Open' ? 'Assigned' : oldStatus;

          db.prepare('UPDATE tickets SET assigned_agent_id = ?, status = ?, updated_at = ? WHERE ticket_id = ?')
            .run(agentId, nextStatus, now, ticketRow.ticket_id);

          db.prepare('INSERT INTO assignments (ticket_id, agent_id, assigned_by, note, assigned_at) VALUES (?, ?, ?, ?, ?)')
            .run(ticketRow.ticket_id, agentId, user.user_id, note || `Assigned to ${agentRow.name}`, now);

          if (nextStatus !== oldStatus) {
            db.prepare('INSERT INTO status_history (ticket_id, old_status, new_status, changed_by, note, changed_at) VALUES (?, ?, ?, ?, ?, ?)')
              .run(ticketRow.ticket_id, oldStatus, nextStatus, user.user_id, note || `Assigned to ${agentRow.name}`, now);
          }

          createAuditLog(db, {
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            actor: user,
            action: isReassign ? 'TICKET_REASSIGNED' : 'TICKET_ASSIGNED',
            details: `Assigned to ${agentRow.name}.${note ? ` Note: ${note}` : ''}`,
            createdAt: now,
          });

          if (agentId !== user.user_id) {
            createNotification(db, {
              userId: agentId,
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              title: isReassign ? `Reassigned: ${ticketRow.ticket_number}` : `Assigned: ${ticketRow.ticket_number}`,
              message: `${user.name} assigned "${ticketRow.subject}" to you.`,
              createdAt: now,
            });
          }

          createNotification(db, {
            userId: ticketRow.user_id,
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            title: `Update on ${ticketRow.ticket_number}`,
            message: `Your ticket has been assigned to ${agentRow.name}.`,
            createdAt: now,
          });
        });

        return sendJson(res, 200, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }

      // PUT /api/tickets/:id/priority
      if (action === 'priority' && method === 'PUT') {
        if (!canSetPriority(user, ticketRow)) {
          return sendError(res, 403, 'You do not have permission to change this ticket\'s priority.');
        }
        const body = await readJsonBody(req, config.maxJsonBodyBytes);
        const priority = String(body.priority || '').trim();
        if (!PRIORITIES.includes(priority)) {
          return sendError(res, 400, `Invalid priority "${priority}". Allowed values: ${PRIORITIES.join(', ')}.`);
        }
        if (priority === ticketRow.priority) {
          return sendError(res, 400, `Ticket priority is already "${priority}".`);
        }

        const now = new Date().toISOString();
        const dueAt = computeDueAt(ticketRow.created_at, getSlaHours(db, priority));

        withTransaction(db, () => {
          db.prepare('UPDATE tickets SET priority = ?, due_at = ?, updated_at = ? WHERE ticket_id = ?')
            .run(priority, dueAt, now, ticketRow.ticket_id);

          createAuditLog(db, {
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            actor: user,
            action: 'PRIORITY_CHANGED',
            details: `Changed priority from "${ticketRow.priority}" to "${priority}".`,
            createdAt: now,
          });

          createNotification(db, {
            userId: ticketRow.user_id,
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            title: `Priority Updated: ${ticketRow.ticket_number}`,
            message: `Priority changed from ${ticketRow.priority} to ${priority}.`,
            createdAt: now,
          });
        });

        return sendJson(res, 200, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }

      // PUT /api/tickets/:id/status
      if (action === 'status' && method === 'PUT') {
        const body = await readJsonBody(req, config.maxJsonBodyBytes);
        const newStatus = String(body.status || '').trim();
        const note = String(body.note || '').trim().slice(0, 2000);
        const resolutionNote = String(body.resolution_note || body.note || '').trim().slice(0, 2000);

        const check = validateTransition(user, ticketRow, newStatus);
        if (!check.ok) {
          return sendError(res, check.status, check.error);
        }

        if (newStatus === 'Resolved' && resolutionNote.length < 5) {
          return sendError(res, 400, 'Please provide a resolution note (at least 5 characters) before resolving the ticket.');
        }

        if (ticketRow.status === 'Resolved' && newStatus === 'In Progress' && note.length < 5) {
          return sendError(res, 400, 'Please include a brief reason (at least 5 characters) when reopening a resolved ticket.');
        }

        const now = new Date().toISOString();
        const oldStatus = ticketRow.status;

        withTransaction(db, () => {
          if (newStatus === 'Resolved') {
            db.prepare(`
              UPDATE tickets
              SET status = 'Resolved', resolution_note = ?, resolved_at = ?, updated_at = ?
              WHERE ticket_id = ?
            `).run(resolutionNote, now, now, ticketRow.ticket_id);

            db.prepare(`
              INSERT INTO messages (ticket_id, sender_id, message, is_resolution_note, created_at)
              VALUES (?, ?, ?, 1, ?)
            `).run(ticketRow.ticket_id, user.user_id, resolutionNote, now);
          } else if (newStatus === 'Open') {
            db.prepare(`
              UPDATE tickets
              SET status = 'Open', assigned_agent_id = NULL, updated_at = ?
              WHERE ticket_id = ?
            `).run(now, ticketRow.ticket_id);
            db.prepare('INSERT INTO assignments (ticket_id, agent_id, assigned_by, note, assigned_at) VALUES (?, NULL, ?, ?, ?)')
              .run(ticketRow.ticket_id, user.user_id, note || 'Returned to Open queue', now);
          } else if (oldStatus === 'Resolved' && newStatus === 'In Progress') {
            db.prepare(`
              UPDATE tickets
              SET status = 'In Progress', resolved_at = NULL, updated_at = ?
              WHERE ticket_id = ?
            `).run(now, ticketRow.ticket_id);
          } else {
            db.prepare('UPDATE tickets SET status = ?, updated_at = ? WHERE ticket_id = ?')
              .run(newStatus, now, ticketRow.ticket_id);
          }

          db.prepare(`
            INSERT INTO status_history (ticket_id, old_status, new_status, changed_by, note, changed_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            ticketRow.ticket_id,
            oldStatus,
            newStatus,
            user.user_id,
            newStatus === 'Resolved' ? resolutionNote : (note || `Status changed to ${newStatus}`),
            now
          );

          createAuditLog(db, {
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            actor: user,
            action: oldStatus === 'Resolved' && newStatus === 'In Progress' ? 'TICKET_REOPENED' : 'STATUS_CHANGED',
            details: `Changed status from "${oldStatus}" to "${newStatus}".${note || resolutionNote ? ` Note: ${(newStatus === 'Resolved' ? resolutionNote : note).slice(0, 160)}` : ''}`,
            createdAt: now,
          });

          if (ticketRow.user_id !== user.user_id) {
            createNotification(db, {
              userId: ticketRow.user_id,
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              title: newStatus === 'Resolved' ? `Resolved: ${ticketRow.ticket_number}` : `Status Update: ${ticketRow.ticket_number}`,
              message: `Status changed from ${oldStatus} to ${newStatus}.`,
              createdAt: now,
            });
          }

          if (ticketRow.assigned_agent_id && ticketRow.assigned_agent_id !== user.user_id) {
            createNotification(db, {
              userId: ticketRow.assigned_agent_id,
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              title: `Status Update: ${ticketRow.ticket_number}`,
              message: `${user.name} changed status to ${newStatus}.`,
              createdAt: now,
            });
          }
        });

        return sendJson(res, 200, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }

      // POST /api/tickets/:id/messages
      if (action === 'messages' && method === 'POST') {
        if (!canCommentOnTicket(user, ticketRow)) {
          return sendError(res, 403, 'You do not have permission to comment on this ticket.');
        }
        const body = await readJsonBody(req, config.maxJsonBodyBytes);
        const message = String(body.message || '').trim();
        const wantsResolutionNote = Boolean(body.is_resolution_note);

        if (message.length < 1 || message.length > 4000) {
          return sendError(res, 400, 'Comment message must be between 1 and 4000 characters.');
        }
        if (wantsResolutionNote && !isStaff(user.role)) {
          return sendError(res, 403, 'Only authorized support staff can add resolution notes.');
        }

        const now = new Date().toISOString();
        withTransaction(db, () => {
          db.prepare(`
            INSERT INTO messages (ticket_id, sender_id, message, is_resolution_note, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(ticketRow.ticket_id, user.user_id, message, wantsResolutionNote ? 1 : 0, now);

          if (wantsResolutionNote) {
            db.prepare('UPDATE tickets SET resolution_note = ?, updated_at = ? WHERE ticket_id = ?')
              .run(message, now, ticketRow.ticket_id);
          } else {
            db.prepare('UPDATE tickets SET updated_at = ? WHERE ticket_id = ?').run(now, ticketRow.ticket_id);
          }

          createAuditLog(db, {
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            actor: user,
            action: wantsResolutionNote ? 'RESOLUTION_NOTE_ADDED' : 'COMMENT_ADDED',
            details: wantsResolutionNote
              ? 'Added a resolution note to the ticket thread.'
              : 'Added a comment to the ticket thread.',
            createdAt: now,
          });

          if (user.user_id === ticketRow.user_id) {
            if (ticketRow.assigned_agent_id) {
              createNotification(db, {
                userId: ticketRow.assigned_agent_id,
                ticketId: ticketRow.ticket_id,
                ticketNumber: ticketRow.ticket_number,
                title: `New Reply: ${ticketRow.ticket_number}`,
                message: `${user.name} replied on "${ticketRow.subject}".`,
                createdAt: now,
              });
            } else {
              notifyManagers(db, {
                excludeUserId: user.user_id,
                ticketId: ticketRow.ticket_id,
                ticketNumber: ticketRow.ticket_number,
                title: `New Reply: ${ticketRow.ticket_number}`,
                message: `${user.name} replied on unassigned ticket "${ticketRow.subject}".`,
                createdAt: now,
              });
            }
          } else {
            createNotification(db, {
              userId: ticketRow.user_id,
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              title: wantsResolutionNote ? `Resolution Note: ${ticketRow.ticket_number}` : `New Reply: ${ticketRow.ticket_number}`,
              message: `${user.name} posted an update on "${ticketRow.subject}".`,
              createdAt: now,
            });
          }
        });

        return sendJson(res, 201, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }

      // POST /api/tickets/:id/attachments
      if (action === 'attachments' && method === 'POST') {
        if (!canUploadAttachment(user, ticketRow)) {
          return sendError(res, 403, 'You do not have permission to attach files to this ticket.');
        }
        const contentType = String(req.headers['content-type'] || '');
        if (!contentType.toLowerCase().includes('multipart/form-data')) {
          return sendError(res, 400, 'Expected multipart/form-data upload.');
        }
        const raw = await readBodyBuffer(req, config.maxMultipartBodyBytes);
        const parsed = parseMultipartBuffer(raw, contentType);
        if (parsed.files.length === 0) {
          return sendError(res, 400, 'Please select a file to upload.');
        }

        const file = parsed.files[0];
        const check = validateAttachment(file, config);
        if (!check.ok) return sendError(res, 400, check.error);

        const saved = saveAttachmentFile(check, file.data, config);
        const now = new Date().toISOString();

        try {
          withTransaction(db, () => {
            db.prepare(`
              INSERT INTO attachments (ticket_id, uploaded_by, file_name, stored_name, file_path, mime_type, file_size, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(ticketRow.ticket_id, user.user_id, check.cleanName, saved.storedName, saved.storedName, check.mimeType, check.size, now);

            db.prepare('UPDATE tickets SET updated_at = ? WHERE ticket_id = ?').run(now, ticketRow.ticket_id);

            createAuditLog(db, {
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              actor: user,
              action: 'ATTACHMENT_UPLOADED',
              details: `Uploaded attachment "${check.cleanName}" (${check.size} bytes).`,
              createdAt: now,
            });
          });
        } catch (err) {
          try { fs.unlinkSync(saved.targetPath); } catch { /* ignore */ }
          throw err;
        }

        return sendJson(res, 201, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }

      // POST /api/tickets/:id/feedback
      if (action === 'feedback' && method === 'POST') {
        if (ticketRow.user_id !== user.user_id) {
          return sendError(res, 403, 'Only the ticket requester can submit resolution feedback.');
        }
        if (ticketRow.status !== 'Resolved') {
          return sendError(res, 400, 'Feedback can only be submitted after the ticket is resolved.');
        }
        const existing = db.prepare('SELECT feedback_id FROM feedback WHERE ticket_id = ?').get(ticketRow.ticket_id);
        if (existing) {
          return sendError(res, 409, 'Feedback has already been submitted for this ticket.');
        }

        const body = await readJsonBody(req, config.maxJsonBodyBytes);
        const rating = Number(body.rating);
        const comment = String(body.comment || '').trim().slice(0, 1000);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
          return sendError(res, 400, 'Rating must be an integer between 1 and 5.');
        }

        const now = new Date().toISOString();
        withTransaction(db, () => {
          db.prepare(`
            INSERT INTO feedback (ticket_id, user_id, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(ticketRow.ticket_id, user.user_id, rating, comment, now);

          createAuditLog(db, {
            ticketId: ticketRow.ticket_id,
            ticketNumber: ticketRow.ticket_number,
            actor: user,
            action: 'FEEDBACK_SUBMITTED',
            details: `Requester rated resolution ${rating}/5 stars.`,
            createdAt: now,
          });

          if (ticketRow.assigned_agent_id) {
            createNotification(db, {
              userId: ticketRow.assigned_agent_id,
              ticketId: ticketRow.ticket_id,
              ticketNumber: ticketRow.ticket_number,
              title: `Feedback Received: ${ticketRow.ticket_number}`,
              message: `${user.name} rated your resolution ${rating}/5 stars.`,
              createdAt: now,
            });
          }
        });

        return sendJson(res, 201, getTicketDetailsPayload(db, user, findTicketByIdentifier(db, ticketRow.ticket_id)));
      }
    }

    return sendError(res, 404, `API endpoint not found: ${method} ${pathname}`);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error('[HelpDesk Pro API Error]', err);
    }
    return sendError(res, status, status >= 500 ? 'An internal server error occurred.' : err.message);
  }
}

module.exports = { handleApiRequest, getAuthenticatedUser };
