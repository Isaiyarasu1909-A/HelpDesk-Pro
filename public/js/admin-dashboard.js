(async function () {
  'use strict';

  const auth = await HD.requireAuth(['team_lead', 'admin']);
  if (!auth) return;

  const isAdmin = auth.user.role === 'admin';
  HDLayout.renderShell({
    user: auth.user,
    activePage: 'admin-dashboard',
    title: isAdmin ? 'Admin Dashboard' : 'Team Lead Dashboard',
    unreadCount: auth.unread_notifications,
  });

  if (isAdmin) {
    document.getElementById('tab-btn-users').classList.remove('hidden');
    document.getElementById('cat-add-form').classList.remove('hidden');
    document.getElementById('cat-role-hint').textContent = 'Administrators can add, toggle, and delete unused categories.';
  } else {
    document.getElementById('adm-heading').textContent = 'Team Lead Dashboard';
    document.getElementById('cat-role-hint').textContent = 'Read-only view (Administrators manage categories).';
  }

  let agents = [];
  let assignTargetTicket = null;

  // Tabs
  const tabButtons = document.querySelectorAll('[data-tab]');
  const panes = {
    tickets: document.getElementById('pane-tickets'),
    analytics: document.getElementById('pane-analytics'),
    categories: document.getElementById('pane-categories'),
    sla: document.getElementById('pane-sla'),
    users: document.getElementById('pane-users'),
    audit: document.getElementById('pane-audit'),
  };

  function activateTab(tabName) {
    tabButtons.forEach((btn) => {
      const active = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    Object.entries(panes).forEach(([key, el]) => {
      el.classList.toggle('hidden', key !== tabName);
    });
    if (tabName === 'categories') loadCategoriesAdmin();
    if (tabName === 'sla') loadSlaRules();
    if (tabName === 'users' && isAdmin) loadUsers();
    if (tabName === 'audit') loadAuditLogs();
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.getAttribute('data-tab')));
  });

  // Load agents dropdown
  async function loadAgents() {
    const data = await HD.request('/api/agents');
    agents = data.agents;
    const filterAgent = document.getElementById('adm-filter-agent');
    filterAgent.innerHTML =
      '<option value="all">All employees</option><option value="unassigned">Unassigned only</option>' +
      agents.map((a) => `<option value="${a.user_id}">${HD.escapeHtml(a.name)}</option>`).join('');
  }

  // Dashboard metrics + workload + overdue + charts
  async function loadDashboard() {
    const data = await HD.request('/api/dashboard');
    const s = data.summary;
    document.getElementById('adm-kpi-total').textContent = s.total;
    document.getElementById('adm-kpi-unassigned').textContent = s.unassigned;
    document.getElementById('adm-kpi-pending').textContent = s.pending;
    document.getElementById('adm-kpi-overdue').textContent = s.overdue;
    document.getElementById('adm-kpi-resolved').textContent = s.resolved;
    document.getElementById('adm-kpi-rating').textContent =
      s.avg_rating != null ? `Avg rating: ${s.avg_rating} / 5 (${s.rated_count})` : 'Avg rating: —';
    document.getElementById('adm-kpi-overdue-card').classList.toggle('kpi-alert', s.overdue > 0);

    const overdueBanner = document.getElementById('adm-overdue-banner');
    if (s.overdue > 0) {
      overdueBanner.textContent = `${s.overdue} ticket${s.overdue === 1 ? ' has' : 's have'} exceeded the configured SLA deadline and need immediate attention.`;
      overdueBanner.classList.remove('hidden');
    } else {
      overdueBanner.classList.add('hidden');
    }

    // Workload sidebar
    const workloadHost = document.getElementById('adm-workload-list');
    const maxLoad = Math.max(1, ...data.workload.map((w) => w.active));
    workloadHost.innerHTML = data.workload
      .map((w) => {
        const pct = Math.round((w.active / maxLoad) * 100);
        const barCls = w.overdue > 0 ? 'bar-red' : w.active >= 3 ? 'bar-amber' : 'bar-blue';
        return `
          <div class="workload-item" data-agent-filter="${w.user_id}" tabindex="0" role="button" aria-label="Filter tickets assigned to ${HD.escapeHtml(w.name)}">
            <div class="workload-header">
              <div class="workload-name">
                <span class="avatar ${HD.roleAvatarClass(w.role)}">${HD.escapeHtml(HD.initials(w.name))}</span>
                <div>
                  <div class="small"><strong>${HD.escapeHtml(w.name)}</strong></div>
                  <div class="small muted">${HD.escapeHtml(w.role_label)}</div>
                </div>
              </div>
              <span class="badge ${w.overdue > 0 ? 'badge-overdue' : 'badge-role'} tabular">${w.active} active</span>
            </div>
            <div class="bar-track"><div class="bar-fill ${barCls}" data-bar-width="${pct}"></div></div>
            <div class="workload-stats tabular">
              <span>In Prog: ${w.in_progress}</span>
              <span>Waiting: ${w.waiting}</span>
              <span>Overdue: ${w.overdue}</span>
              <span>Resolved: ${w.resolved}</span>
            </div>
          </div>`;
      })
      .join('');
    HD.applyBarWidths(workloadHost);
    workloadHost.querySelectorAll('[data-agent-filter]').forEach((el) => {
      const applyFilter = () => {
        document.getElementById('adm-filter-agent').value = el.getAttribute('data-agent-filter');
        document.getElementById('adm-filter-overdue').checked = false;
        loadTickets();
      };
      el.addEventListener('click', applyFilter);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          applyFilter();
        }
      });
    });

    // Overdue list
    const overdueHost = document.getElementById('adm-overdue-list');
    if (!data.overdue_tickets.length) {
      overdueHost.innerHTML = '<div class="alert alert-success">All active tickets are within SLA deadlines.</div>';
    } else {
      overdueHost.innerHTML = data.overdue_tickets
        .map((t) => {
          const sla = HD.formatSlaStatus(t);
          return `
            <a class="notif-item unread" href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}">
              <strong>${HD.escapeHtml(t.ticket_number)} · ${HD.escapeHtml(t.priority)}</strong>
              <p>${HD.escapeHtml(t.subject)}</p>
              <span>${HD.escapeHtml(sla.label)} · Owner: ${HD.escapeHtml(t.agent_name || 'Unassigned')}</span>
            </a>`;
        })
        .join('');
    }

    // Charts
    const renderBars = (hostId, entries, colorFn) => {
      const host = document.getElementById(hostId);
      const maxVal = Math.max(1, ...entries.map(([, v]) => v));
      host.innerHTML = entries
        .map(([label, val]) => {
          const pct = Math.round((val / maxVal) * 100);
          return `
            <div class="bar-row">
              <div class="bar-meta">
                <span>${HD.escapeHtml(label)}</span>
                <strong class="tabular">${val}</strong>
              </div>
              <div class="bar-track"><div class="bar-fill ${colorFn(label)}" data-bar-width="${pct}"></div></div>
            </div>`;
        })
        .join('') || '<p class="small muted">No data yet.</p>';
      HD.applyBarWidths(host);
    };

    const statusColors = {
      Open: 'bar-blue',
      Assigned: 'bar-sky',
      'In Progress': 'bar-amber',
      'Waiting for Requester': 'bar-indigo',
      Resolved: 'bar-green',
    };
    const priorityColors = {
      Critical: 'bar-red',
      High: 'bar-amber',
      Medium: 'bar-blue',
      Low: 'bar-slate',
    };
    renderBars('chart-status', Object.entries(data.by_status), (k) => statusColors[k] || 'bar-blue');
    renderBars('chart-priority', Object.entries(data.by_priority), (k) => priorityColors[k] || 'bar-blue');
    renderBars(
      'chart-category',
      Object.entries(data.by_category).sort((a, b) => b[1] - a[1]),
      () => 'bar-sky'
    );
  }

  // Tickets table
  const qInput = document.getElementById('adm-filter-q');
  const catSelect = document.getElementById('adm-filter-category');
  const priSelect = document.getElementById('adm-filter-priority');
  const stSelect = document.getElementById('adm-filter-status');
  const agentSelect = document.getElementById('adm-filter-agent');
  const overdueCheck = document.getElementById('adm-filter-overdue');
  const tbody = document.getElementById('adm-tickets-tbody');

  async function loadCategoryFilter() {
    const data = await HD.request('/api/categories');
    catSelect.innerHTML =
      '<option value="all">All categories</option>' +
      data.categories.map((c) => `<option value="${HD.escapeHtml(c.name)}">${HD.escapeHtml(c.name)}</option>`).join('');
  }

  async function loadTickets() {
    const params = new URLSearchParams();
    if (qInput.value.trim()) params.set('q', qInput.value.trim());
    if (catSelect.value !== 'all') params.set('category', catSelect.value);
    if (priSelect.value !== 'all') params.set('priority', priSelect.value);
    if (stSelect.value !== 'all') params.set('status', stSelect.value);
    if (agentSelect.value !== 'all') params.set('agent_id', agentSelect.value);
    if (overdueCheck.checked) params.set('overdue', 'true');

    const data = await HD.request(`/api/tickets?${params.toString()}`);
    document.getElementById('adm-count-label').textContent = `${data.count} ticket${data.count === 1 ? '' : 's'}`;
    if (!data.tickets.length) {
      tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state"><h4>No tickets match your filters</h4></div></td></tr>';
      return;
    }

    tbody.innerHTML = data.tickets
      .map((t) => {
        const sla = HD.formatSlaStatus(t);
        return `
          <tr>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="ticket-num">${HD.escapeHtml(t.ticket_number)}</a>
              ${t.is_overdue ? `<div class="table-sub">${HD.overdueBadgeHtml(t)}</div>` : ''}
            </td>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="table-subject">${HD.escapeHtml(t.subject)}</a>
              <div class="table-sub">${HD.escapeHtml(t.category)} · ${HD.escapeHtml(t.requester_name)}</div>
            </td>
            <td>${HD.priorityBadgeHtml(t.priority)}</td>
            <td>${HD.statusBadgeHtml(t.status)}</td>
            <td>${t.agent_name ? HD.escapeHtml(t.agent_name) : '<span class="muted">Unassigned</span>'}</td>
            <td class="small tabular">${sla.overdue ? `<span class="badge badge-overdue">${HD.escapeHtml(sla.label)}</span>` : `<span class="secondary">${HD.escapeHtml(sla.label)}</span>`}</td>
            <td>
              <div class="actions-cell">
                ${t.status !== 'Resolved' ? `<button type="button" class="btn btn-secondary btn-sm" data-assign-num="${HD.escapeHtml(t.ticket_number)}" data-assign-agent="${t.assigned_agent_id || ''}" data-assign-subj="${HD.escapeHtml(t.subject)}">Assign</button>` : ''}
                <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="btn btn-primary btn-sm">Open</a>
              </div>
            </td>
          </tr>`;
      })
      .join('');

    tbody.querySelectorAll('[data-assign-num]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openAssignDialog(
          btn.getAttribute('data-assign-num'),
          btn.getAttribute('data-assign-subj'),
          btn.getAttribute('data-assign-agent')
        );
      });
    });
  }

  // Assign Dialog
  const assignDialog = document.getElementById('assign-dialog');
  function openAssignDialog(ticketNum, subject, currentAgentId) {
    assignTargetTicket = ticketNum;
    document.getElementById('assign-dialog-title').textContent = `Assign ${ticketNum}`;
    document.getElementById('assign-dialog-subtitle').textContent = subject;
    document.getElementById('assign-dialog-note').value = '';
    const sel = document.getElementById('assign-dialog-agent');
    sel.innerHTML =
      '<option value="unassigned">— Unassigned (Open queue) —</option>' +
      agents
        .map(
          (a) =>
            `<option value="${a.user_id}"${String(a.user_id) === String(currentAgentId) ? ' selected' : ''}>${HD.escapeHtml(a.name)} (${HD.escapeHtml(a.role_label)})</option>`
        )
        .join('');
    assignDialog.showModal();
  }

  document.getElementById('assign-dialog-close').addEventListener('click', () => assignDialog.close());
  document.getElementById('assign-dialog-cancel').addEventListener('click', () => assignDialog.close());
  document.getElementById('assign-dialog-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!assignTargetTicket) return;
    const val = document.getElementById('assign-dialog-agent').value;
    const note = document.getElementById('assign-dialog-note').value.trim();
    try {
      await HD.request(`/api/tickets/${encodeURIComponent(assignTargetTicket)}/assign`, {
        method: 'PUT',
        body: { agent_id: val === 'unassigned' ? null : Number(val), note },
      });
      assignDialog.close();
      HD.showToast(`Updated assignment for ${assignTargetTicket}.`, 'success');
      await Promise.all([loadDashboard(), loadTickets()]);
    } catch (err) {
      HD.showToast(err.message, 'error');
    }
  });

  // Categories Tab
  async function loadCategoriesAdmin() {
    const data = await HD.request(`/api/categories${isAdmin ? '?all=1' : ''}`);
    const host = document.getElementById('cat-tbody');
    host.innerHTML = data.categories
      .map(
        (c) => `
        <tr>
          <td><strong>${HD.escapeHtml(c.name)}</strong></td>
          <td class="secondary">${HD.escapeHtml(c.description || '—')}</td>
          <td class="tabular">${c.ticket_count ?? '—'}</td>
          <td>${c.is_active ? '<span class="badge status-resolved">Active</span>' : '<span class="badge badge-role">Disabled</span>'}</td>
          <td>
            ${
              isAdmin
                ? `<div class="row-wrap">
                    <button type="button" class="btn btn-secondary btn-sm" data-cat-toggle="${c.category_id}" data-cat-active="${c.is_active ? '1' : '0'}">${c.is_active ? 'Disable' : 'Enable'}</button>
                    ${Number(c.ticket_count || 0) === 0 ? `<button type="button" class="btn btn-danger btn-sm" data-cat-del="${c.category_id}">Delete</button>` : ''}
                  </div>`
                : '<span class="small muted">Admin only</span>'
            }
          </td>
        </tr>`
      )
      .join('');

    host.querySelectorAll('[data-cat-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-cat-toggle');
        const nextActive = btn.getAttribute('data-cat-active') !== '1';
        try {
          await HD.request(`/api/categories/${id}`, { method: 'PUT', body: { is_active: nextActive } });
          HD.showToast(`Category ${nextActive ? 'enabled' : 'disabled'}.`, 'success');
          await Promise.all([loadCategoriesAdmin(), loadCategoryFilter()]);
        } catch (err) {
          HD.showToast(err.message, 'error');
        }
      });
    });

    host.querySelectorAll('[data-cat-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-cat-del');
        try {
          await HD.request(`/api/categories/${id}`, { method: 'DELETE' });
          HD.showToast('Category deleted.', 'success');
          await Promise.all([loadCategoriesAdmin(), loadCategoryFilter()]);
        } catch (err) {
          HD.showToast(err.message, 'error');
        }
      });
    });
  }

  document.getElementById('cat-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEl = document.getElementById('cat-name-input');
    const descEl = document.getElementById('cat-desc-input');
    try {
      await HD.request('/api/categories', {
        method: 'POST',
        body: { name: nameEl.value.trim(), description: descEl.value.trim() },
      });
      nameEl.value = '';
      descEl.value = '';
      HD.showToast('Category created.', 'success');
      await Promise.all([loadCategoriesAdmin(), loadCategoryFilter()]);
    } catch (err) {
      HD.showToast(err.message, 'error');
    }
  });

  // SLA Rules Tab
  async function loadSlaRules() {
    const data = await HD.request('/api/sla-rules');
    const host = document.getElementById('sla-tbody');
    host.innerHTML = data.sla_rules
      .map(
        (r) => `
        <tr>
          <td>${HD.priorityBadgeHtml(r.priority)}</td>
          <td>
            <input type="number" class="input sla-input" aria-label="${HD.escapeHtml(r.priority)} priority SLA deadline in hours" min="1" max="720" value="${r.deadline_hours}" data-sla-input="${HD.escapeHtml(r.priority)}" ${isAdmin ? '' : 'disabled'}>
          </td>
          <td class="small muted tabular">${HD.escapeHtml(HD.formatDateTime(r.updated_at))}</td>
          <td>
            ${
              isAdmin
                ? `<button type="button" class="btn btn-primary btn-sm" data-sla-save="${HD.escapeHtml(r.priority)}">Save</button>`
                : '<span class="small muted">Admin only</span>'
            }
          </td>
        </tr>`
      )
      .join('');

    host.querySelectorAll('[data-sla-save]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pri = btn.getAttribute('data-sla-save');
        const input = host.querySelector(`[data-sla-input="${pri}"]`);
        const hours = Number(input.value);
        try {
          await HD.request(`/api/sla-rules/${encodeURIComponent(pri)}`, {
            method: 'PUT',
            body: { deadline_hours: hours },
          });
          HD.showToast(`${pri} SLA updated to ${hours}h. Overdue checks refreshed.`, 'success');
          await Promise.all([loadSlaRules(), loadDashboard(), loadTickets()]);
        } catch (err) {
          HD.showToast(err.message, 'error');
        }
      });
    });
  }

  // Users Tab (Admin)
  async function loadUsers() {
    if (!isAdmin) return;
    const data = await HD.request('/api/users');
    const host = document.getElementById('users-tbody');
    host.innerHTML = data.users
      .map(
        (u) => `
        <tr>
          <td><strong>${HD.escapeHtml(u.name)}</strong></td>
          <td class="secondary">${HD.escapeHtml(u.email)}</td>
          <td>
            <select class="select" data-user-role-sel="${u.user_id}" aria-label="Role for ${HD.escapeHtml(u.name)}" ${u.user_id === auth.user.user_id ? 'disabled' : ''}>
              <option value="requester"${u.role === 'requester' ? ' selected' : ''}>Requester</option>
              <option value="agent"${u.role === 'agent' ? ' selected' : ''}>Support Agent</option>
              <option value="team_lead"${u.role === 'team_lead' ? ' selected' : ''}>Team Lead</option>
              <option value="admin"${u.role === 'admin' ? ' selected' : ''}>Administrator</option>
            </select>
          </td>
          <td class="tabular">${u.created_count}</td>
          <td class="tabular">${u.active_assigned_count}</td>
          <td class="small muted tabular">${HD.escapeHtml(HD.formatDateTime(u.created_at))}</td>
        </tr>`
      )
      .join('');

    host.querySelectorAll('[data-user-role-sel]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.getAttribute('data-user-role-sel');
        try {
          await HD.request(`/api/users/${id}/role`, { method: 'PUT', body: { role: sel.value } });
          HD.showToast('User role updated.', 'success');
          await Promise.all([loadAgents(), loadDashboard()]);
        } catch (err) {
          HD.showToast(err.message, 'error');
          await loadUsers();
        }
      });
    });
  }

  const userDialog = document.getElementById('user-dialog');
  const userDialogAlert = document.getElementById('user-dialog-alert');
  document.getElementById('open-add-user-btn').addEventListener('click', () => {
    HD.safeAlert(userDialogAlert, '');
    document.getElementById('user-dialog-form').reset();
    userDialog.showModal();
  });
  document.getElementById('user-dialog-close').addEventListener('click', () => userDialog.close());
  document.getElementById('user-dialog-cancel').addEventListener('click', () => userDialog.close());
  document.getElementById('user-dialog-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(userDialogAlert, '');
    try {
      await HD.request('/api/users', {
        method: 'POST',
        body: {
          name: document.getElementById('new-user-name').value.trim(),
          email: document.getElementById('new-user-email').value.trim(),
          password: document.getElementById('new-user-password').value,
          role: document.getElementById('new-user-role').value,
        },
      });
      userDialog.close();
      HD.showToast('User account created.', 'success');
      await Promise.all([loadUsers(), loadAgents(), loadDashboard()]);
    } catch (err) {
      HD.safeAlert(userDialogAlert, err.message);
    }
  });

  // Audit Trail Tab
  const auditQ = document.getElementById('audit-filter-q');
  const auditAction = document.getElementById('audit-filter-action');
  async function loadAuditLogs() {
    const params = new URLSearchParams();
    if (auditQ.value.trim()) params.set('q', auditQ.value.trim());
    if (auditAction.value !== 'all') params.set('action', auditAction.value);
    const data = await HD.request(`/api/audit-logs?${params.toString()}`);
    const host = document.getElementById('audit-tbody');
    if (!data.audit_logs.length) {
      host.innerHTML = '<tr><td colspan="5" class="empty-state">No audit events match your filter.</td></tr>';
      return;
    }
    host.innerHTML = data.audit_logs
      .map(
        (l) => `
        <tr>
          <td class="small tabular secondary">${HD.escapeHtml(HD.formatDateTime(l.created_at))}</td>
          <td><span class="badge badge-role mono">${HD.escapeHtml(l.action)}</span></td>
          <td>${l.ticket_number ? `<a href="/ticket-details.html?id=${encodeURIComponent(l.ticket_number)}" class="ticket-num">${HD.escapeHtml(l.ticket_number)}</a>` : '<span class="muted">—</span>'}</td>
          <td>${HD.escapeHtml(l.actor_name || 'System')} <span class="small muted">(${HD.escapeHtml(l.actor_role || 'system')})</span></td>
          <td class="secondary">${HD.escapeHtml(l.details)}</td>
        </tr>`
      )
      .join('');
  }

  // Filter bindings
  qInput.addEventListener('input', HD.debounce(loadTickets, 220));
  catSelect.addEventListener('change', loadTickets);
  priSelect.addEventListener('change', loadTickets);
  stSelect.addEventListener('change', loadTickets);
  agentSelect.addEventListener('change', loadTickets);
  overdueCheck.addEventListener('change', loadTickets);
  document.getElementById('adm-filter-reset').addEventListener('click', () => {
    qInput.value = '';
    catSelect.value = 'all';
    priSelect.value = 'all';
    stSelect.value = 'all';
    agentSelect.value = 'all';
    overdueCheck.checked = false;
    loadTickets();
  });
  document.getElementById('adm-show-overdue-btn').addEventListener('click', () => {
    overdueCheck.checked = true;
    stSelect.value = 'all';
    agentSelect.value = 'all';
    loadTickets();
  });
  auditQ.addEventListener('input', HD.debounce(loadAuditLogs, 220));
  auditAction.addEventListener('change', loadAuditLogs);

  await Promise.all([loadAgents(), loadCategoryFilter(), loadDashboard(), loadTickets()]);
})();
