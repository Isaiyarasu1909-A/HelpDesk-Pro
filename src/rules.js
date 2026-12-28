'use strict';

const ROLES = ['requester', 'agent', 'team_lead', 'admin'];
const STAFF_ROLES = ['agent', 'team_lead', 'admin'];
const MANAGER_ROLES = ['team_lead', 'admin'];

const ROLE_LABELS = {
  requester: 'Requester',
  agent: 'Support Agent',
  team_lead: 'Team Lead',
  admin: 'Administrator',
};

const STATUSES = [
  'Open',
  'Assigned',
  'In Progress',
  'Waiting for Requester',
  'Resolved',
];

const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

const DEFAULT_SLA_HOURS = {
  Critical: 4,
  High: 12,
  Medium: 24,
  Low: 72,
};

const DEFAULT_CATEGORIES = [
  { name: 'Technical Support', description: 'Application errors, software issues, and general technical help.' },
  { name: 'Network & Wi-Fi', description: 'Campus/office Wi-Fi, VPN, Ethernet, and connectivity issues.' },
  { name: 'Account & Access', description: 'Login issues, password resets, permissions, and account lockouts.' },
  { name: 'Hardware & Devices', description: 'Laptops, desktops, printers, projectors, and lab equipment.' },
  { name: 'Software & Email', description: 'Email configuration, licenses, installation, and productivity tools.' },
  { name: 'Billing & Fees', description: 'Invoices, fee receipts, payment failures, and refund inquiries.' },
  { name: 'Facilities', description: 'Classroom, office, electrical, seating, or maintenance requests.' },
  { name: 'General Inquiry', description: 'Other questions, feedback, or uncategorized support requests.' },
];

// Allowed state machine transitions.
// Transitions from Open -> Assigned happen via assignment (Team Lead/Admin).
// Reopening Resolved -> In Progress is restricted to Team Lead/Admin.
const ALLOWED_TRANSITIONS = {
  Open: ['Assigned'],
  Assigned: ['In Progress', 'Waiting for Requester', 'Open'],
  'In Progress': ['Waiting for Requester', 'Resolved', 'Assigned'],
  'Waiting for Requester': ['In Progress', 'Resolved', 'Assigned'],
  Resolved: ['In Progress'],
};

function isStaff(role) {
  return STAFF_ROLES.includes(role);
}

function isManager(role) {
  return MANAGER_ROLES.includes(role);
}

function isAdmin(role) {
  return role === 'admin';
}

function dashboardPathForRole(role) {
  if (role === 'admin' || role === 'team_lead') return '/admin-dashboard.html';
  if (role === 'agent') return '/agent-dashboard.html';
  return '/requester-dashboard.html';
}

function canViewTicket(user, ticket) {
  if (!user || !ticket) return false;
  if (isManager(user.role)) return true;
  if (user.role === 'agent') {
    return ticket.assigned_agent_id === user.user_id || ticket.user_id === user.user_id;
  }
  return ticket.user_id === user.user_id;
}

function canCommentOnTicket(user, ticket) {
  return canViewTicket(user, ticket);
}

function canUploadAttachment(user, ticket) {
  return canViewTicket(user, ticket);
}

function canAssignTicket(user) {
  return Boolean(user && isManager(user.role));
}

function canSetPriority(user, ticket) {
  if (!user || !ticket) return false;
  if (isManager(user.role)) return true;
  if (user.role === 'agent') return ticket.assigned_agent_id === user.user_id;
  return false;
}

function getAllowedTransitionsForUser(user, ticket) {
  if (!user || !ticket) return [];
  if (user.role === 'requester') return [];
  if (user.role === 'agent' && ticket.assigned_agent_id !== user.user_id) return [];

  const next = ALLOWED_TRANSITIONS[ticket.status] || [];
  if (user.role === 'agent') {
    return next.filter((target) => {
      if (ticket.status === 'Open' && target === 'Assigned') return false;
      if (ticket.status === 'Assigned' && target === 'Open') return false;
      if (ticket.status === 'Resolved' && target === 'In Progress') return false;
      return true;
    });
  }
  return [...next];
}

function validateTransition(user, ticket, newStatus) {
  if (!STATUSES.includes(newStatus)) {
    return { ok: false, status: 400, error: `Invalid status "${newStatus}". Allowed values: ${STATUSES.join(', ')}.` };
  }
  if (!user || user.role === 'requester') {
    return { ok: false, status: 403, error: 'Only authorized support staff can update ticket status.' };
  }
  if (user.role === 'agent' && ticket.assigned_agent_id !== user.user_id) {
    return { ok: false, status: 403, error: 'Support agents can only update tickets assigned to them.' };
  }
  if (ticket.status === newStatus) {
    return { ok: false, status: 400, error: `Ticket is already in "${newStatus}" status.` };
  }

  const baseAllowed = ALLOWED_TRANSITIONS[ticket.status] || [];
  if (!baseAllowed.includes(newStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid status transition from "${ticket.status}" to "${newStatus}". Allowed next statuses: ${baseAllowed.join(', ') || 'none'}.`,
    };
  }

  if (ticket.status === 'Open' && newStatus === 'Assigned' && !ticket.assigned_agent_id) {
    return {
      ok: false,
      status: 400,
      error: 'Assign a support agent using the assignment endpoint before moving a ticket from "Open" to "Assigned".',
    };
  }

  if (ticket.status === 'Resolved' && newStatus === 'In Progress' && !isManager(user.role)) {
    return { ok: false, status: 403, error: 'Only a Team Lead or Administrator can reopen a resolved ticket.' };
  }

  if (ticket.status === 'Assigned' && newStatus === 'Open' && !isManager(user.role)) {
    return { ok: false, status: 403, error: 'Only a Team Lead or Administrator can return an assigned ticket to the Open queue.' };
  }

  return { ok: true };
}

function isTicketOverdue(ticket, nowMs = Date.now()) {
  if (!ticket || ticket.status === 'Resolved' || !ticket.due_at) return false;
  const dueMs = Date.parse(ticket.due_at);
  if (Number.isNaN(dueMs)) return false;
  return dueMs < nowMs;
}

function computeDueAt(createdAtIso, slaHours) {
  const baseMs = Date.parse(createdAtIso);
  const hours = Number(slaHours);
  const safeMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : 24;
  return new Date(safeMs + safeHours * 3600 * 1000).toISOString();
}

module.exports = {
  ROLES,
  STAFF_ROLES,
  MANAGER_ROLES,
  ROLE_LABELS,
  STATUSES,
  PRIORITIES,
  DEFAULT_SLA_HOURS,
  DEFAULT_CATEGORIES,
  ALLOWED_TRANSITIONS,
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
  isTicketOverdue,
  computeDueAt,
};
