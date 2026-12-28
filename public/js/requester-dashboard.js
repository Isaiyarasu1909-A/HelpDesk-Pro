(async function () {
  'use strict';

  const auth = await HD.requireAuth();
  if (!auth) return;

  HDLayout.renderShell({
    user: auth.user,
    activePage: 'requester-dashboard',
    title: 'Requester Dashboard',
    unreadCount: auth.unread_notifications,
  });

  document.getElementById('req-greeting').textContent = `Welcome, ${auth.user.name.split(' ')[0]}`;

  const qInput = document.getElementById('filter-q');
  const categorySelect = document.getElementById('filter-category');
  const prioritySelect = document.getElementById('filter-priority');
  const statusSelect = document.getElementById('filter-status');
  const resetBtn = document.getElementById('filter-reset');
  const tbody = document.getElementById('tickets-tbody');
  const countLabel = document.getElementById('ticket-count-label');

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

  function renderStats(tickets) {
    const total = tickets.length;
    const pending = tickets.filter((t) => t.status !== 'Resolved').length;
    const waiting = tickets.filter((t) => t.status === 'Waiting for Requester').length;
    const resolved = tickets.filter((t) => t.status === 'Resolved').length;

    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-pending').textContent = pending;
    document.getElementById('kpi-waiting').textContent = waiting;
    document.getElementById('kpi-resolved').textContent = resolved;
  }

  async function loadTickets(updateKpis = false) {
    const params = new URLSearchParams({ scope: 'mine' });
    if (qInput.value.trim()) params.set('q', qInput.value.trim());
    if (categorySelect.value !== 'all') params.set('category', categorySelect.value);
    if (prioritySelect.value !== 'all') params.set('priority', prioritySelect.value);
    if (statusSelect.value !== 'all') params.set('status', statusSelect.value);

    try {
      const data = await HD.request(`/api/tickets?${params.toString()}`);
      if (updateKpis) renderStats(data.tickets);
      countLabel.textContent = `${data.count} ticket${data.count === 1 ? '' : 's'}`;
      if (!data.tickets.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7">
              <div class="empty-state">
                ${HD.icon('ticket')}
                <h4>No tickets found</h4>
                <p class="small">Try adjusting your filters or submit a new support request.</p>
                <a class="btn btn-primary btn-sm" href="/create-ticket.html">Create Ticket</a>
              </div>
            </td>
          </tr>`;
        return;
      }

      tbody.innerHTML = data.tickets
        .map(
          (t) => `
          <tr>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="ticket-num">${HD.escapeHtml(t.ticket_number)}</a>
              ${t.is_overdue ? `<div class="table-sub">${HD.overdueBadgeHtml(t)}</div>` : ''}
            </td>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="table-subject">${HD.escapeHtml(t.subject)}</a>
              <div class="table-sub">${HD.escapeHtml(t.category)}${t.attachment_count ? ` · ${t.attachment_count} attachment${t.attachment_count > 1 ? 's' : ''}` : ''}${t.message_count ? ` · ${t.message_count} msg${t.message_count > 1 ? 's' : ''}` : ''}</div>
            </td>
            <td>${HD.priorityBadgeHtml(t.priority)}</td>
            <td>
              ${HD.statusBadgeHtml(t.status)}
              ${t.rating ? `<div class="table-sub star-display" title="Rated ${t.rating}/5">${HD.starsText(t.rating)}</div>` : ''}
            </td>
            <td>${t.agent_name ? HD.escapeHtml(t.agent_name) : '<span class="muted">Unassigned</span>'}</td>
            <td class="tabular small secondary" title="${HD.escapeHtml(HD.formatDateTime(t.updated_at))}">${HD.escapeHtml(HD.formatRelativeTime(t.updated_at))}</td>
            <td>
              <a href="/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}" class="btn btn-secondary btn-sm">View</a>
            </td>
          </tr>`
        )
        .join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">${HD.escapeHtml(err.message)}</td></tr>`;
    }
  }

  const debouncedLoad = HD.debounce(loadTickets, 220);
  qInput.addEventListener('input', debouncedLoad);
  categorySelect.addEventListener('change', loadTickets);
  prioritySelect.addEventListener('change', loadTickets);
  statusSelect.addEventListener('change', loadTickets);
  resetBtn.addEventListener('click', () => {
    qInput.value = '';
    categorySelect.value = 'all';
    prioritySelect.value = 'all';
    statusSelect.value = 'all';
    loadTickets();
  });

  await Promise.all([loadCategories(), loadTickets(true)]);
})();
