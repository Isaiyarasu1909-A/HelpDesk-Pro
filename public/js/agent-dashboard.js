(async function () {
  'use strict';

  const auth = await HD.requireAuth(['agent', 'team_lead', 'admin']);
  if (!auth) return;

  HDLayout.renderShell({
    user: auth.user,
    activePage: 'agent-dashboard',
    title: 'Agent Queue',
    unreadCount: auth.unread_notifications,
  });

  const isManager = auth.user.role === 'team_lead' || auth.user.role === 'admin';
  if (isManager) {
    document.getElementById('tab-all').classList.remove('hidden');
    document.getElementById('link-admin-overview').classList.remove('hidden');
  }

  let currentScope = 'assigned';
  const qInput = document.getElementById('ag-filter-q');
  const categorySelect = document.getElementById('ag-filter-category');
  const prioritySelect = document.getElementById('ag-filter-priority');
  const statusSelect = document.getElementById('ag-filter-status');
  const overdueCheck = document.getElementById('ag-filter-overdue');
  const resetBtn = document.getElementById('ag-filter-reset');
  const tbody = document.getElementById('ag-tbody');
  const countLabel = document.getElementById('ag-count-label');

  async function loadCategories() {
    try {
      const data = await HD.request('/api/categories');
      for (const c of data.categories) {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = c.name;
        categorySelect.appendChild(opt);
      }
    } catch {
      // Non-fatal
    }
  }

  function renderKpis(list) {
    const overdue = list.filter((t) => t.is_overdue).length;
    document.getElementById('ag-kpi-active').textContent = list.filter((t) => t.status !== 'Resolved').length;
    document.getElementById('ag-kpi-progress').textContent = list.filter((t) => t.status === 'In Progress').length;
    document.getElementById('ag-kpi-waiting').textContent = list.filter((t) => t.status === 'Waiting for Requester').length;
    document.getElementById('ag-kpi-overdue').textContent = overdue;
    document.getElementById('ag-kpi-resolved').textContent = list.filter((t) => t.status === 'Resolved').length;
    document.getElementById('ag-kpi-overdue-card').classList.toggle('kpi-alert', overdue > 0);
  }

  async function loadQueue(updateKpis = false) {
    const params = new URLSearchParams();
    if (currentScope === 'assigned') params.set('scope', 'assigned');
    if (qInput.value.trim()) params.set('q', qInput.value.trim());
    if (categorySelect.value !== 'all') params.set('category', categorySelect.value);
    if (prioritySelect.value !== 'all') params.set('priority', prioritySelect.value);
    if (statusSelect.value !== 'all') params.set('status', statusSelect.value);
    if (overdueCheck.checked) params.set('overdue', 'true');

    try {
      const data = await HD.request(`/api/tickets?${params.toString()}`);
      if (updateKpis) renderKpis(data.tickets);
      countLabel.textContent = `${data.count} ticket${data.count === 1 ? '' : 's'}`;
      if (!data.tickets.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8">
              <div class="empty-state">
                ${HD.icon('inbox')}
                <h4>No matching tickets</h4>
                <p class="small">There are no tickets in this queue view matching your current filters.</p>
              </div>
            </td>
          </tr>`;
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
              <div class="table-sub">Requester: ${HD.escapeHtml(t.requester_name)}${currentScope === 'all' ? ` · Owner: ${HD.escapeHtml(t.agent_name || 'Unassigned')}` : ''}</div>
            </td>
            <td class="secondary">${HD.escapeHtml(t.category)}</td>
            <td>${HD.priorityBadgeHtml(t.priority)}</td>
            <td>${HD.statusBadgeHtml(t.status)}</td>
            <td class="small tabular">${sla.overdue ? `<span class="badge badge-overdue">${HD.escapeHtml(sla.label)}</span>` : `<span class="secondary">${HD.escapeHtml(sla.label)}</span>`}</td>
            <td class="small tabular secondary" title="${HD.escapeHtml(HD.formatDateTime(t.updated_at))}">${HD.escapeHtml(HD.formatRelativeTime(t.updated_at))}</td>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="btn btn-primary btn-sm">Open</a>
            </td>
          </tr>`;
        })
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-state">${HD.escapeHtml(err.message)}</td></tr>`;
    }
  }

  document.querySelectorAll('[data-scope]').forEach((tab) => {
    tab.addEventListener('click', () => {
      currentScope = tab.getAttribute('data-scope');
      document.querySelectorAll('[data-scope]').forEach((btn) => {
        const active = btn === tab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      loadQueue(true);
    });
  });

  qInput.addEventListener('input', HD.debounce(loadQueue, 220));
  categorySelect.addEventListener('change', loadQueue);
  prioritySelect.addEventListener('change', loadQueue);
  statusSelect.addEventListener('change', loadQueue);
  overdueCheck.addEventListener('change', loadQueue);
  resetBtn.addEventListener('click', () => {
    qInput.value = '';
    categorySelect.value = 'all';
    prioritySelect.value = 'all';
    statusSelect.value = 'all';
    overdueCheck.checked = false;
    loadQueue();
  });

  await Promise.all([loadCategories(), loadQueue(true)]);
})();
