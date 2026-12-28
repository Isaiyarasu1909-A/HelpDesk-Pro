(async function () {
  'use strict';

  const auth = await HD.requireAuth();
  if (!auth) return;

  const params = new URLSearchParams(window.location.search);
  const ticketId = params.get('id');
  const justCreated = params.get('created') === '1';

  HDLayout.renderShell({
    user: auth.user,
    activePage: '',
    title: ticketId ? `Ticket ${ticketId}` : 'Ticket Details',
    unreadCount: auth.unread_notifications,
  });

  const backLink = document.getElementById('back-link');
  backLink.href = auth.user.dashboard_url || '/requester-dashboard.html';

  const loadingEl = document.getElementById('td-loading');
  const contentEl = document.getElementById('td-content');
  const errorBanner = document.getElementById('td-error-banner');
  const createdBanner = document.getElementById('td-created-banner');
  const controlAlert = document.getElementById('td-control-alert');

  if (!ticketId) {
    loadingEl.classList.add('hidden');
    HD.safeAlert(errorBanner, 'No ticket ID provided in the URL.');
    return;
  }

  let currentPayload = null;
  let agentsCache = null;
  let selectedRating = 0;

  async function ensureAgentsLoaded() {
    if (agentsCache) return agentsCache;
    if (auth.user.role === 'team_lead' || auth.user.role === 'admin') {
      const data = await HD.request('/api/agents');
      agentsCache = data.agents;
      return agentsCache;
    }
    return [];
  }

  function renderAttachments(attachments, canUpload) {
    const host = document.getElementById('td-attachments');
    document.getElementById('td-att-count').textContent = `${attachments.length} file${attachments.length === 1 ? '' : 's'}`;
    if (!attachments.length) {
      host.innerHTML = '<p class="small muted">No attachments uploaded for this ticket.</p>';
    } else {
      host.innerHTML = attachments
        .map(
          (att) => `
          <div class="attachment-card">
            ${HD.icon('file')}
            <div class="attachment-card-info">
              <div class="attachment-name" title="${HD.escapeHtml(att.file_name)}">${HD.escapeHtml(att.file_name)}</div>
              <div class="small muted">${HD.escapeHtml(HD.formatFileSize(att.file_size))} · ${HD.escapeHtml(att.uploader_name)}</div>
            </div>
            <a class="btn btn-secondary btn-sm" href="${HD.escapeHtml(att.download_url)}">Download</a>
          </div>`
        )
        .join('');
    }
    document.getElementById('td-upload-form').classList.toggle('hidden', !canUpload);
  }

  function renderThread(messages, permissions) {
    const host = document.getElementById('td-thread');
    document.getElementById('td-msg-count').textContent = `${messages.length} message${messages.length === 1 ? '' : 's'}`;
    if (!messages.length) {
      host.innerHTML = '<p class="small muted">No comments yet. Use the form below to post the first update.</p>';
    } else {
      host.innerHTML = messages
        .map((m) => {
          const isStaffRole = m.sender_role !== 'requester';
          const cls = m.is_resolution_note ? 'message-item message-resolution' : isStaffRole ? 'message-item message-staff' : 'message-item';
          return `
            <article class="${cls}">
              <div class="message-header">
                <div class="message-author">
                  <span class="avatar ${HD.roleAvatarClass(m.sender_role)}">${HD.escapeHtml(HD.initials(m.sender_name))}</span>
                  <div>
                    <div>${HD.escapeHtml(m.sender_name)}</div>
                    <div class="small muted">${HD.escapeHtml(m.sender_role_label)}</div>
                  </div>
                  ${m.is_resolution_note ? '<span class="badge status-resolved">Resolution Note</span>' : ''}
                </div>
                <span class="small muted tabular">${HD.escapeHtml(HD.formatDateTime(m.created_at))}</span>
              </div>
              <div class="message-body">${HD.escapeHtml(m.message)}</div>
            </article>`;
        })
        .join('');
    }

    document.getElementById('td-reply-form').classList.toggle('hidden', !permissions.can_comment);
    document.getElementById('td-resnote-wrap').classList.toggle('hidden', !permissions.can_add_resolution_note);
  }

  function renderFeedback(ticket, feedback, permissions) {
    const card = document.getElementById('td-feedback-card');
    const body = document.getElementById('td-feedback-body');

    if (feedback) {
      card.classList.remove('hidden');
      body.innerHTML = `
        <div class="stack-sm">
          <div class="row-wrap">
            <span class="star-display" aria-label="Rated ${feedback.rating} out of 5">${HD.starsText(feedback.rating)}</span>
            <strong>${feedback.rating} / 5</strong>
            <span class="small muted">by ${HD.escapeHtml(feedback.user_name)} · ${HD.escapeHtml(HD.formatDateTime(feedback.created_at))}</span>
          </div>
          ${feedback.comment ? `<p class="message-body">${HD.escapeHtml(feedback.comment)}</p>` : '<p class="small muted">No written comment provided.</p>'}
        </div>`;
      return;
    }

    if (permissions.can_submit_feedback) {
      card.classList.remove('hidden');
      selectedRating = 0;
      body.innerHTML = `
        <form id="td-feedback-form" class="form-stack" novalidate>
          <p class="small secondary">Your issue is resolved. How satisfied are you with the support experience?</p>
          <div class="star-row" role="radiogroup" aria-label="Star rating">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}
          </div>
          <div class="field">
            <label for="td-fb-comment">Feedback comment (optional)</label>
            <textarea class="textarea" id="td-fb-comment" rows="2" maxlength="1000" placeholder="Share what went well or how we can improve..."></textarea>
          </div>
          <button type="submit" class="btn btn-success btn-sm">Submit Feedback</button>
        </form>`;

      const starBtns = body.querySelectorAll('[data-star]');
      starBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedRating = Number(btn.getAttribute('data-star'));
          starBtns.forEach((b) => {
            b.classList.toggle('selected', Number(b.getAttribute('data-star')) <= selectedRating);
          });
        });
      });

      document.getElementById('td-feedback-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (selectedRating < 1) {
          HD.showToast('Please select a star rating from 1 to 5.', 'warning');
          return;
        }
        try {
          const comment = document.getElementById('td-fb-comment').value.trim();
          const data = await HD.request(`/api/tickets/${encodeURIComponent(ticket.ticket_number)}/feedback`, {
            method: 'POST',
            body: { rating: selectedRating, comment },
          });
          HD.showToast('Thank you for your feedback!', 'success');
          render(data);
        } catch (err) {
          HD.showToast(err.message, 'error');
        }
      });
      return;
    }

    card.classList.add('hidden');
  }

  async function renderControls(ticket, permissions) {
    const controlsCard = document.getElementById('td-controls-card');
    const assignForm = document.getElementById('td-assign-form');
    const priorityForm = document.getElementById('td-priority-form');
    const statusForm = document.getElementById('td-status-form');
    HD.safeAlert(controlAlert, '');

    const hasAny = permissions.can_assign || permissions.can_set_priority || permissions.allowed_transitions.length > 0;
    controlsCard.classList.toggle('hidden', !hasAny);
    if (!hasAny) return;

    assignForm.classList.toggle('hidden', !permissions.can_assign);
    if (permissions.can_assign) {
      const agents = await ensureAgentsLoaded();
      const select = document.getElementById('td-assign-select');
      select.innerHTML =
        '<option value="unassigned">— Unassigned (Open queue) —</option>' +
        agents
          .map(
            (ag) =>
              `<option value="${ag.user_id}"${ticket.assigned_agent_id === ag.user_id ? ' selected' : ''}>${HD.escapeHtml(ag.name)} (${HD.escapeHtml(ag.role_label)})</option>`
          )
          .join('');
    }

    priorityForm.classList.toggle('hidden', !permissions.can_set_priority);
    if (permissions.can_set_priority) {
      document.getElementById('td-priority-select').value = ticket.priority;
    }

    statusForm.classList.toggle('hidden', permissions.allowed_transitions.length === 0);
    if (permissions.allowed_transitions.length > 0) {
      const statusSelect = document.getElementById('td-status-select');
      statusSelect.innerHTML = permissions.allowed_transitions
        .map((st) => `<option value="${HD.escapeHtml(st)}">${HD.escapeHtml(st)}</option>`)
        .join('');
      const syncLabel = () => {
        const target = statusSelect.value;
        const lbl = document.getElementById('td-status-note-label');
        const btn = document.getElementById('td-status-btn');
        if (target === 'Resolved') {
          lbl.textContent = 'Resolution Note (required)';
          btn.textContent = 'Resolve Ticket';
          btn.className = 'btn btn-success btn-sm';
        } else if (ticket.status === 'Resolved' && target === 'In Progress') {
          lbl.textContent = 'Reopen Reason (required)';
          btn.textContent = 'Reopen Ticket';
          btn.className = 'btn btn-primary btn-sm';
        } else {
          lbl.textContent = 'Transition Note (optional)';
          btn.textContent = `Move to ${target}`;
          btn.className = 'btn btn-primary btn-sm';
        }
      };
      statusSelect.onchange = syncLabel;
      syncLabel();
    }
  }

  function renderTimelines(data) {
    document.getElementById('td-status-history').innerHTML = data.status_history
      .map(
        (sh) => `
        <li>
          <div class="timeline-title">${sh.old_status ? `${HD.escapeHtml(sh.old_status)} → ` : ''}${HD.escapeHtml(sh.new_status)}</div>
          <div class="timeline-meta">${HD.escapeHtml(sh.changed_by_name)} · ${HD.escapeHtml(HD.formatDateTime(sh.changed_at))}</div>
          ${sh.note ? `<div class="timeline-note">${HD.escapeHtml(sh.note)}</div>` : ''}
        </li>`
      )
      .join('') || '<li class="muted small">No status history recorded.</li>';

    document.getElementById('td-assignment-history').innerHTML = data.assignments.length
      ? data.assignments
          .map(
            (asg) => `
            <li>
              <div class="timeline-title">${asg.agent_name ? `Assigned to ${HD.escapeHtml(asg.agent_name)}` : 'Returned to Unassigned'}</div>
              <div class="timeline-meta">By ${HD.escapeHtml(asg.assigned_by_name)} · ${HD.escapeHtml(HD.formatDateTime(asg.assigned_at))}</div>
              ${asg.note ? `<div class="timeline-note">${HD.escapeHtml(asg.note)}</div>` : ''}
            </li>`
          )
          .join('')
      : '<li><div class="timeline-note muted">Not assigned yet.</div></li>';

    document.getElementById('td-audit-trail').innerHTML = data.audit_logs
      .map(
        (log) => `
        <li>
          <div class="timeline-title mono small">${HD.escapeHtml(log.action)}</div>
          <div class="timeline-meta">${HD.escapeHtml(log.actor_name || 'System')} · ${HD.escapeHtml(HD.formatDateTime(log.created_at))}</div>
          <div class="timeline-note">${HD.escapeHtml(log.details)}</div>
        </li>`
      )
      .join('');
  }

  async function render(data) {
    currentPayload = data;
    const t = data.ticket;
    const sla = HD.formatSlaStatus(t);

    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    if (justCreated) {
      createdBanner.textContent = `Ticket ${t.ticket_number} has been created and added to the Open queue.`;
      createdBanner.classList.remove('hidden');
      window.history.replaceState({}, '', `/ticket-details.html?id=${encodeURIComponent(t.ticket_number)}`);
    }

    document.title = `${t.ticket_number} – ${t.subject} – HelpDesk Pro`;
    document.querySelector('.topbar-title').textContent = t.ticket_number;

    document.getElementById('td-hero').innerHTML = `
      <div class="row-wrap">
        <span class="ticket-num">${HD.escapeHtml(t.ticket_number)}</span>
        ${HD.statusBadgeHtml(t.status)}
        ${HD.priorityBadgeHtml(t.priority)}
        ${HD.overdueBadgeHtml(t)}
      </div>
      <h2 class="ticket-hero-title">${HD.escapeHtml(t.subject)}</h2>
      <div class="ticket-meta-strip">
        <span>Category: <strong>${HD.escapeHtml(t.category)}</strong></span>
        <span>Requester: <strong>${HD.escapeHtml(t.requester_name)}</strong></span>
        <span>Owner: <strong>${HD.escapeHtml(t.agent_name || 'Unassigned')}</strong></span>
        <span>SLA: <strong>${HD.escapeHtml(sla.label)}</strong></span>
      </div>`;

    document.getElementById('td-created-at').textContent = HD.formatDateTime(t.created_at);
    document.getElementById('td-description').textContent = t.description;

    const resCard = document.getElementById('td-resolution-card');
    if (t.status === 'Resolved' && t.resolution_note) {
      resCard.classList.remove('hidden');
      document.getElementById('td-resolution-text').textContent = t.resolution_note;
      document.getElementById('td-resolved-at').textContent = `Resolved ${HD.formatDateTime(t.resolved_at)}`;
    } else {
      resCard.classList.add('hidden');
    }

    document.getElementById('td-summary-kv').innerHTML = `
      <dt>Ticket ID</dt><dd class="mono">${HD.escapeHtml(t.ticket_number)}</dd>
      <dt>Status</dt><dd>${HD.statusBadgeHtml(t.status)}</dd>
      <dt>Priority</dt><dd>${HD.priorityBadgeHtml(t.priority)}</dd>
      <dt>Category</dt><dd>${HD.escapeHtml(t.category)}</dd>
      <dt>Requester</dt><dd>${HD.escapeHtml(t.requester_name)}</dd>
      <dt>Assigned To</dt><dd>${HD.escapeHtml(t.agent_name || 'Unassigned')}</dd>
      <dt>SLA Target</dt><dd>${t.sla_hours}h (${HD.escapeHtml(sla.label)})</dd>
      <dt>Due Date</dt><dd class="tabular">${HD.escapeHtml(HD.formatDateTime(t.due_at))}</dd>
      <dt>Created</dt><dd class="tabular">${HD.escapeHtml(HD.formatDateTime(t.created_at))}</dd>
      <dt>Updated</dt><dd class="tabular">${HD.escapeHtml(HD.formatRelativeTime(t.updated_at))}</dd>`;

    renderAttachments(data.attachments, data.permissions.can_upload);
    renderThread(data.messages, data.permissions);
    renderFeedback(t, data.feedback, data.permissions);
    renderTimelines(data);
    await renderControls(t, data.permissions);
  }

  // Event handlers
  document.getElementById('td-reply-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const textarea = document.getElementById('td-reply-text');
    const resCheck = document.getElementById('td-resnote-check');
    const msg = textarea.value.trim();
    if (!msg) return;

    const btn = document.getElementById('td-reply-submit');
    btn.disabled = true;
    try {
      const data = await HD.request(`/api/tickets/${encodeURIComponent(currentPayload.ticket.ticket_number)}/messages`, {
        method: 'POST',
        body: { message: msg, is_resolution_note: resCheck.checked },
      });
      textarea.value = '';
      resCheck.checked = false;
      HD.showToast('Comment posted.', 'success');
      await render(data);
    } catch (err) {
      HD.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('td-upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fileInput = document.getElementById('td-file-input');
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      HD.showToast('Choose a file first.', 'warning');
      return;
    }
    const fd = new FormData();
    fd.append('attachment', file);
    const btn = document.getElementById('td-upload-btn');
    btn.disabled = true;
    try {
      const data = await HD.request(`/api/tickets/${encodeURIComponent(currentPayload.ticket.ticket_number)}/attachments`, {
        method: 'POST',
        body: fd,
      });
      fileInput.value = '';
      HD.showToast('Attachment uploaded.', 'success');
      await render(data);
    } catch (err) {
      HD.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('td-assign-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(controlAlert, '');
    const agentVal = document.getElementById('td-assign-select').value;
    const note = document.getElementById('td-assign-note').value.trim();
    try {
      const data = await HD.request(`/api/tickets/${encodeURIComponent(currentPayload.ticket.ticket_number)}/assign`, {
        method: 'PUT',
        body: { agent_id: agentVal === 'unassigned' ? null : Number(agentVal), note },
      });
      document.getElementById('td-assign-note').value = '';
      HD.showToast('Assignment updated.', 'success');
      await render(data);
    } catch (err) {
      HD.safeAlert(controlAlert, err.message);
    }
  });

  document.getElementById('td-priority-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(controlAlert, '');
    const priority = document.getElementById('td-priority-select').value;
    try {
      const data = await HD.request(`/api/tickets/${encodeURIComponent(currentPayload.ticket.ticket_number)}/priority`, {
        method: 'PUT',
        body: { priority },
      });
      HD.showToast(`Priority set to ${priority}.`, 'success');
      await render(data);
    } catch (err) {
      HD.safeAlert(controlAlert, err.message);
    }
  });

  document.getElementById('td-status-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(controlAlert, '');
    const status = document.getElementById('td-status-select').value;
    const noteEl = document.getElementById('td-status-note');
    const note = noteEl.value.trim();
    try {
      const payload = status === 'Resolved' ? { status, resolution_note: note, note } : { status, note };
      const data = await HD.request(`/api/tickets/${encodeURIComponent(currentPayload.ticket.ticket_number)}/status`, {
        method: 'PUT',
        body: payload,
      });
      noteEl.value = '';
      HD.showToast(`Status updated to ${status}.`, 'success');
      await render(data);
    } catch (err) {
      HD.safeAlert(controlAlert, err.message);
    }
  });

  try {
    const initial = await HD.request(`/api/tickets/${encodeURIComponent(ticketId)}`);
    await render(initial);
  } catch (err) {
    loadingEl.classList.add('hidden');
    HD.safeAlert(errorBanner, err.message || 'Unable to load this ticket.');
  }
})();
