'use strict';

const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const {
  DEFAULT_SLA_HOURS,
  DEFAULT_CATEGORIES,
  isTicketOverdue,
  computeDueAt,
} = require('./rules');

function openDatabase(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initSchema(db);
  ensureDefaults(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('requester', 'agent', 'team_lead', 'admin')),
      theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
      auto_tour INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      category_id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sla_rules (
      priority TEXT PRIMARY KEY CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
      deadline_hours INTEGER NOT NULL CHECK (deadline_hours > 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      ticket_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      assigned_agent_id INTEGER NULL,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
      status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Assigned', 'In Progress', 'Waiting for Requester', 'Resolved')),
      resolution_note TEXT NULL,
      due_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id),
      FOREIGN KEY (assigned_agent_id) REFERENCES users(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);
    CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category);
    CREATE INDEX IF NOT EXISTS idx_tickets_agent ON tickets(assigned_agent_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id);

    CREATE TABLE IF NOT EXISTS messages (
      message_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL,
      message TEXT NOT NULL,
      is_resolution_note INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_ticket ON messages(ticket_id);

    CREATE TABLE IF NOT EXISTS attachments (
      attachment_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      uploaded_by INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      file_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (uploaded_by) REFERENCES users(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_ticket ON attachments(ticket_id);

    CREATE TABLE IF NOT EXISTS assignments (
      assignment_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      agent_id INTEGER NULL,
      assigned_by INTEGER NOT NULL,
      note TEXT NULL,
      assigned_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (agent_id) REFERENCES users(user_id),
      FOREIGN KEY (assigned_by) REFERENCES users(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_assignments_ticket ON assignments(ticket_id);

    CREATE TABLE IF NOT EXISTS status_history (
      history_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      old_status TEXT NULL,
      new_status TEXT NOT NULL,
      changed_by INTEGER NOT NULL,
      note TEXT NULL,
      changed_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (changed_by) REFERENCES users(user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_status_history_ticket ON status_history(ticket_id);

    CREATE TABLE IF NOT EXISTS audit_logs (
      audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NULL,
      ticket_number TEXT NULL,
      actor_id INTEGER NULL,
      actor_name TEXT NULL,
      actor_role TEXT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE SET NULL,
      FOREIGN KEY (actor_id) REFERENCES users(user_id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_ticket ON audit_logs(ticket_number);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS notifications (
      notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      ticket_id INTEGER NULL,
      ticket_number TEXT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

    CREATE TABLE IF NOT EXISTS feedback (
      feedback_id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(user_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      session_id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS revoked_sessions (
      sid TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      reset_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
  `);

  // Safe schema migration for existing SQLite databases created before user preferences
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('theme')) {
    db.exec("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark'));");
  }
  if (!userCols.includes('auto_tour')) {
    db.exec('ALTER TABLE users ADD COLUMN auto_tour INTEGER NOT NULL DEFAULT 1;');
  }
}

function ensureDefaults(db) {
  const now = new Date().toISOString();

  db.prepare(`
    INSERT OR IGNORE INTO meta (key, value) VALUES ('next_ticket_number', '1001')
  `).run();

  const insertSla = db.prepare(`
    INSERT OR IGNORE INTO sla_rules (priority, deadline_hours, updated_at)
    VALUES (?, ?, ?)
  `);
  for (const [priority, hours] of Object.entries(DEFAULT_SLA_HOURS)) {
    insertSla.run(priority, hours, now);
  }

  const categoryCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  if (categoryCount === 0) {
    const insertCategory = db.prepare(`
      INSERT INTO categories (name, description, is_active, created_at)
      VALUES (?, ?, 1, ?)
    `);
    for (const cat of DEFAULT_CATEGORIES) {
      insertCategory.run(cat.name, cat.description, now);
    }
  }
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed.
    }
    throw err;
  }
}

function allocateTicketNumber(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'next_ticket_number'").get();
  const nextNum = row ? Number.parseInt(row.value, 10) : 1001;
  db.prepare("UPDATE meta SET value = ? WHERE key = 'next_ticket_number'").run(String(nextNum + 1));
  return `HD-${nextNum}`;
}

function getSlaHours(db, priority) {
  const row = db.prepare('SELECT deadline_hours FROM sla_rules WHERE priority = ?').get(priority);
  return row ? Number(row.deadline_hours) : (DEFAULT_SLA_HOURS[priority] || 24);
}

function getAllSlaRules(db) {
  return db.prepare(`
    SELECT priority, deadline_hours, updated_at
    FROM sla_rules
    ORDER BY CASE priority
      WHEN 'Critical' THEN 1
      WHEN 'High' THEN 2
      WHEN 'Medium' THEN 3
      WHEN 'Low' THEN 4
    END
  `).all();
}

function recalculateDueDatesForPriority(db, priority, deadlineHours) {
  const tickets = db.prepare(`
    SELECT ticket_id, created_at
    FROM tickets
    WHERE priority = ? AND status != 'Resolved'
  `).all(priority);

  const updateStmt = db.prepare('UPDATE tickets SET due_at = ? WHERE ticket_id = ?');
  for (const t of tickets) {
    updateStmt.run(computeDueAt(t.created_at, deadlineHours), t.ticket_id);
  }
}

function createAuditLog(db, { ticketId = null, ticketNumber = null, actor = null, action, details, createdAt = new Date().toISOString() }) {
  db.prepare(`
    INSERT INTO audit_logs (ticket_id, ticket_number, actor_id, actor_name, actor_role, action, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ticketId,
    ticketNumber,
    actor ? actor.user_id : null,
    actor ? actor.name : 'System',
    actor ? actor.role : 'system',
    action,
    details,
    createdAt
  );
}

function createNotification(db, { userId, ticketId = null, ticketNumber = null, title, message, createdAt = new Date().toISOString() }) {
  if (!userId) return;
  db.prepare(`
    INSERT INTO notifications (user_id, ticket_id, ticket_number, title, message, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(userId, ticketId, ticketNumber, title, message, createdAt);
}

function notifyManagers(db, { excludeUserId = null, ticketId, ticketNumber, title, message, createdAt }) {
  const managers = db.prepare("SELECT user_id FROM users WHERE role IN ('team_lead', 'admin')").all();
  for (const m of managers) {
    if (excludeUserId && m.user_id === excludeUserId) continue;
    createNotification(db, { userId: m.user_id, ticketId, ticketNumber, title, message, createdAt });
  }
}

function enrichTicketRow(row, slaMap, nowMs = Date.now()) {
  if (!row) return null;
  const overdue = isTicketOverdue(row, nowMs);
  const dueMs = Date.parse(row.due_at);
  const hoursRemaining = Number.isNaN(dueMs) ? null : Math.round(((dueMs - nowMs) / 3600000) * 10) / 10;
  return {
    ticket_id: row.ticket_id,
    ticket_number: row.ticket_number,
    user_id: row.user_id,
    requester_name: row.requester_name,
    requester_email: row.requester_email,
    assigned_agent_id: row.assigned_agent_id,
    agent_name: row.agent_name || null,
    agent_email: row.agent_email || null,
    category: row.category,
    subject: row.subject,
    description: row.description,
    priority: row.priority,
    status: row.status,
    resolution_note: row.resolution_note || null,
    due_at: row.due_at,
    sla_hours: slaMap ? slaMap[row.priority] : (DEFAULT_SLA_HOURS[row.priority] || 24),
    is_overdue: overdue,
    hours_remaining: hoursRemaining,
    created_at: row.created_at,
    updated_at: row.updated_at,
    resolved_at: row.resolved_at || null,
    message_count: Number(row.message_count ?? 0),
    attachment_count: Number(row.attachment_count ?? 0),
    rating: row.rating != null ? Number(row.rating) : null,
  };
}

function getSlaMap(db) {
  const map = { ...DEFAULT_SLA_HOURS };
  for (const row of getAllSlaRules(db)) {
    map[row.priority] = Number(row.deadline_hours);
  }
  return map;
}

const TICKET_SELECT_SQL = `
  SELECT
    t.*,
    u.name AS requester_name,
    u.email AS requester_email,
    a.name AS agent_name,
    a.email AS agent_email,
    (SELECT COUNT(*) FROM messages m WHERE m.ticket_id = t.ticket_id) AS message_count,
    (SELECT COUNT(*) FROM attachments att WHERE att.ticket_id = t.ticket_id) AS attachment_count,
    f.rating AS rating
  FROM tickets t
  JOIN users u ON u.user_id = t.user_id
  LEFT JOIN users a ON a.user_id = t.assigned_agent_id
  LEFT JOIN feedback f ON f.ticket_id = t.ticket_id
`;

function findTicketByIdentifier(db, identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    return db.prepare(`${TICKET_SELECT_SQL} WHERE t.ticket_id = ?`).get(Number(raw)) || null;
  }
  return db.prepare(`${TICKET_SELECT_SQL} WHERE UPPER(t.ticket_number) = UPPER(?)`).get(raw) || null;
}

module.exports = {
  openDatabase,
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
};
