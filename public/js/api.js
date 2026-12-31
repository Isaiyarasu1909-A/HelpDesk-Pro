/* HelpDesk Pro – Shared Client Utilities, API Wrapper & UI Helpers */
(function () {
  'use strict';

  const ICONS = {
    headset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
    ticket: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 17v2M13 11v2"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>',
    compass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  };

  function icon(name) {
    return ICONS[name] || '';
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function request(path, options = {}) {
    const opts = {
      credentials: 'same-origin',
      ...options,
      headers: { ...(options.headers || {}) },
    };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }

    const res = await fetch(path, opts);
    let data = null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        data = await res.json();
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function requireAuth(allowedRoles = null) {
    try {
      const data = await request('/api/auth/me');
      if (allowedRoles && !allowedRoles.includes(data.user.role)) {
        window.location.replace(data.user.dashboard_url || '/requester-dashboard.html');
        return null;
      }
      return data;
    } catch (err) {
      if (err.status === 401) {
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.replace(`/login.html?next=${next}`);
        return null;
      }
      throw err;
    }
  }

  function showToast(message, type = 'info') {
    let wrap = document.getElementById('hd-toasts');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'hd-toasts';
      wrap.className = 'toast-container';
      wrap.setAttribute('aria-live', 'polite');
      document.body.appendChild(wrap);
    }
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(text);
    wrap.appendChild(toast);

    window.setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  }

  function formatRelativeTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    const diffSec = Math.round((d.getTime() - Date.now()) / 1000);
    const abs = Math.abs(diffSec);
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    if (abs < 60) return 'just now';
    if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
    return rtf.format(Math.round(diffSec / 86400), 'day');
  }

  function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatSlaStatus(ticket) {
    if (ticket.status === 'Resolved') return { label: 'Completed', overdue: false };
    if (ticket.is_overdue) {
      const hrs = Math.abs(ticket.hours_remaining || 0);
      return {
        label: hrs >= 24 ? `Overdue by ${Math.round(hrs / 24)}d` : `Overdue by ${Math.max(1, Math.round(hrs))}h`,
        overdue: true,
      };
    }
    const hrs = ticket.hours_remaining;
    if (hrs == null) return { label: '—', overdue: false };
    if (hrs < 1) return { label: 'Due < 1h', overdue: false };
    if (hrs < 24) return { label: `Due in ${Math.round(hrs)}h`, overdue: false };
    return { label: `Due in ${Math.round(hrs / 24)}d`, overdue: false };
  }

  function initials(name) {
    return String(name || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');
  }

  function roleAvatarClass(role) {
    if (role === 'admin') return 'avatar-indigo';
    if (role === 'team_lead') return 'avatar-amber';
    if (role === 'agent') return 'avatar-primary';
    return 'avatar-success';
  }

  function statusBadgeHtml(status) {
    const slugMap = {
      Open: 'status-open',
      Assigned: 'status-assigned',
      'In Progress': 'status-in-progress',
      'Waiting for Requester': 'status-waiting',
      Resolved: 'status-resolved',
    };
    const cls = slugMap[status] || 'status-open';
    return `<span class="badge ${cls}"><span class="badge-dot"></span>${escapeHtml(status)}</span>`;
  }

  function priorityBadgeHtml(priority) {
    const slug = String(priority || 'medium').toLowerCase();
    return `<span class="badge priority-${escapeHtml(slug)}">${escapeHtml(priority)}</span>`;
  }

  function overdueBadgeHtml(ticket) {
    if (!ticket.is_overdue) return '';
    return `<span class="badge badge-overdue">Overdue</span>`;
  }

  function starsText(rating) {
    const n = Math.max(0, Math.min(5, Number(rating || 0)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  function debounce(fn, delayMs = 240) {
    let timer;
    return (...args) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn(...args), delayMs);
    };
  }

  function applyBarWidths(root = document) {
    root.querySelectorAll('[data-bar-width]').forEach((el) => {
      const pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-bar-width') || 0)));
      el.style.width = `${pct}%`;
    });
  }

  function safeAlert(container, message, type = 'error') {
    if (!container) return;
    if (!message) {
      container.classList.add('hidden');
      container.textContent = '';
      return;
    }
    container.className = `alert alert-${type}`;
    container.textContent = message;
    container.classList.remove('hidden');
  }

  function getAvatar(userId) {
    try {
      const val = window.localStorage.getItem(`hd_avatar_${userId}`);
      return val && val.startsWith('data:image/') ? val : null;
    } catch {
      return null;
    }
  }

  function setAvatar(userId, dataUrl) {
    try {
      window.localStorage.setItem(`hd_avatar_${userId}`, dataUrl);
      return true;
    } catch {
      return false;
    }
  }

  function clearAvatar(userId) {
    try {
      window.localStorage.removeItem(`hd_avatar_${userId}`);
    } catch {
      // Ignore
    }
  }

  function buildTourSteps(user) {
    const commonStart = {
      title: `Welcome to HelpDesk Pro, ${user.name.split(' ')[0]}!`,
      body: 'Here is a quick walkthrough of your workspace so you can manage complaints and support tickets effortlessly.',
      tip: `Signed in as ${user.role_label}`,
    };
    const roleSteps =
      user.role === 'requester'
        ? [
            { title: 'Track Your Requests', body: 'Your dashboard shows total, pending, waiting-for-you, and resolved tickets with live search and filters.', tip: 'Click any HD-XXXX ID to view updates' },
            { title: 'Create a New Ticket', body: 'Submit complaints with category, subject, description, and optional file attachments (up to 5 MB).', tip: 'Every request gets a unique HD-XXXX number' },
            { title: 'Reply & Rate Resolutions', body: 'Open a ticket thread to answer support questions and leave a 1–5 star rating after resolution.', tip: 'Check the bell icon for unread updates' },
          ]
        : user.role === 'agent'
          ? [
              { title: 'Work Your Agent Queue', body: 'View tickets assigned directly to you, prioritized by SLA deadlines and overdue alerts.', tip: 'Filter by priority, status, or overdue only' },
              { title: 'Update Status Safely', body: 'Move tickets cleanly through Assigned → In Progress → Waiting for Requester → Resolved with notes.', tip: 'Resolving requires a resolution note' },
              { title: 'Communicate in Threads', body: 'Post comments, attach diagnostic files, and check full status and audit history on every ticket.', tip: 'Use the Settings page to adjust Dark Mode' },
            ]
          : [
              { title: 'Monitor Tickets & Overdue Alerts', body: 'Track pending, unassigned, and overdue tickets across the organization with instant filtering and CSV export.', tip: 'Overdue alerts trigger from priority SLA hours' },
              { title: 'Balance Agent Workload', body: 'Use the Support-Agent Workload cards to spot busy or overdue queues and click any agent to filter tickets.', tip: 'Click Assign to route or reassign ownership' },
              { title: 'Configure Categories, SLAs & Users', body: 'Administrators can manage categories, priority SLA deadlines, user roles, and search the global Audit Trail.', tip: 'Open the Reports tab for status & priority charts' },
            ];

    return [
      commonStart,
      ...roleSteps,
      {
        title: 'Customize Appearance & Preferences',
        body: 'Visit Profile & Settings anytime to upload a photo preview, update your display name, switch between Light & Dark Mode, or turn off this automatic tour.',
        tip: 'Tip: Use the Dark/Light button in the top bar for instant switching',
      },
    ];
  }

  function startTour(user) {
    const existing = document.getElementById('hd-tour-dialog');
    if (existing) existing.remove();

    const steps = buildTourSteps(user);
    let idx = 0;

    const dialog = document.createElement('dialog');
    dialog.id = 'hd-tour-dialog';
    dialog.className = 'modal tour-modal';
    dialog.setAttribute('aria-labelledby', 'tour-step-title');

    dialog.innerHTML = `
      <div class="modal-header">
        <div class="row-wrap">
          <span class="tour-icon">${icon('compass')}</span>
          <strong class="small secondary">Workspace Guided Tour</strong>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="tour-close-x" aria-label="Close tour">✕</button>
      </div>
      <div class="modal-body stack-md">
        <div class="tour-progress" id="tour-progress" aria-hidden="true"></div>
        <h3 id="tour-step-title"></h3>
        <p class="secondary" id="tour-step-body"></p>
        <div class="tour-tip small" id="tour-step-tip"></div>
      </div>
      <div class="modal-footer tour-footer">
        <button type="button" class="btn btn-ghost btn-sm" id="tour-skip-btn">Skip Tour</button>
        <div class="row-wrap">
          <button type="button" class="btn btn-secondary btn-sm" id="tour-prev-btn">Back</button>
          <button type="button" class="btn btn-primary btn-sm" id="tour-next-btn">Next</button>
        </div>
      </div>
    `;

    document.body.appendChild(dialog);

    const progressEl = dialog.querySelector('#tour-progress');
    const titleEl = dialog.querySelector('#tour-step-title');
    const bodyEl = dialog.querySelector('#tour-step-body');
    const tipEl = dialog.querySelector('#tour-step-tip');
    const prevBtn = dialog.querySelector('#tour-prev-btn');
    const nextBtn = dialog.querySelector('#tour-next-btn');

    function renderStep() {
      const s = steps[idx];
      titleEl.textContent = s.title;
      bodyEl.textContent = s.body;
      tipEl.textContent = s.tip;
      progressEl.innerHTML = steps
        .map((_, i) => `<span class="tour-dot${i === idx ? ' active' : i < idx ? ' done' : ''}"></span>`)
        .join('');
      prevBtn.disabled = idx === 0;
      nextBtn.textContent = idx === steps.length - 1 ? 'Finish Tour' : 'Next';
    }

    const closeTour = () => {
      dialog.close();
      dialog.remove();
    };

    dialog.querySelector('#tour-close-x').addEventListener('click', closeTour);
    dialog.querySelector('#tour-skip-btn').addEventListener('click', closeTour);
    prevBtn.addEventListener('click', () => {
      if (idx > 0) {
        idx -= 1;
        renderStep();
      }
    });
    nextBtn.addEventListener('click', () => {
      if (idx < steps.length - 1) {
        idx += 1;
        renderStep();
      } else {
        closeTour();
      }
    });

    renderStep();
    dialog.showModal();
  }

  window.HD = {
    icon,
    escapeHtml,
    request,
    requireAuth,
    showToast,
    formatDateTime,
    formatRelativeTime,
    formatFileSize,
    formatSlaStatus,
    initials,
    roleAvatarClass,
    statusBadgeHtml,
    priorityBadgeHtml,
    overdueBadgeHtml,
    starsText,
    debounce,
    applyBarWidths,
    safeAlert,
    getAvatar,
    setAvatar,
    clearAvatar,
    startTour,
  };
})();
