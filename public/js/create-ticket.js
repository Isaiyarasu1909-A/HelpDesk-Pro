(async function () {
  'use strict';

  const auth = await HD.requireAuth();
  if (!auth) return;

  HDLayout.renderShell({
    user: auth.user,
    activePage: 'create-ticket',
    title: 'Create Ticket',
    unreadCount: auth.unread_notifications,
  });

  const form = document.getElementById('create-ticket-form');
  const categorySelect = document.getElementById('ticket-category');
  const priorityField = document.getElementById('priority-field');
  const prioritySelect = document.getElementById('ticket-priority');
  const subjectInput = document.getElementById('ticket-subject');
  const descInput = document.getElementById('ticket-description');
  const descCounter = document.getElementById('desc-counter');
  const fileInput = document.getElementById('ticket-attachment');
  const dropzone = document.getElementById('dropzone');
  const fileChip = document.getElementById('selected-file-chip');
  const fileNameLabel = document.getElementById('selected-file-name');
  const clearFileBtn = document.getElementById('clear-file-btn');
  const alertBox = document.getElementById('create-alert');
  const submitBtn = document.getElementById('create-submit');

  const ALLOWED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.txt', '.csv', '.doc', '.docx']);
  const MAX_BYTES = 5 * 1024 * 1024;
  let chosenFile = null;

  if (auth.user.role === 'team_lead' || auth.user.role === 'admin') {
    priorityField.classList.remove('hidden');
    document.getElementById('cat-priority-grid').classList.remove('form-grid-single');
  }

  try {
    const data = await HD.request('/api/categories');
    for (const c of data.categories) {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      categorySelect.appendChild(opt);
    }
  } catch (err) {
    HD.safeAlert(alertBox, 'Could not load categories. Please refresh the page.');
  }

  descInput.addEventListener('input', () => {
    descCounter.textContent = `${descInput.value.length} / 5000 characters`;
  });

  function applySelectedFile(file) {
    HD.safeAlert(alertBox, '');
    if (!file) {
      chosenFile = null;
      fileChip.classList.add('hidden');
      fileInput.value = '';
      return;
    }
    const dot = file.name.lastIndexOf('.');
    const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!ALLOWED_EXT.has(ext)) {
      HD.safeAlert(alertBox, `File type "${ext || 'unknown'}" is not allowed. Use PNG, JPG, GIF, WEBP, PDF, TXT, CSV, DOC, or DOCX.`);
      chosenFile = null;
      fileChip.classList.add('hidden');
      fileInput.value = '';
      return;
    }
    if (file.size > MAX_BYTES) {
      HD.safeAlert(alertBox, 'Attachment exceeds the 5 MB size limit.');
      chosenFile = null;
      fileChip.classList.add('hidden');
      fileInput.value = '';
      return;
    }
    chosenFile = file;
    fileNameLabel.textContent = `${file.name} (${HD.formatFileSize(file.size)})`;
    fileChip.classList.remove('hidden');
  }

  fileInput.addEventListener('change', () => {
    applySelectedFile(fileInput.files && fileInput.files[0]);
  });

  clearFileBtn.addEventListener('click', () => applySelectedFile(null));

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) applySelectedFile(file);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(alertBox, '');

    const category = categorySelect.value;
    const subject = subjectInput.value.trim();
    const description = descInput.value.trim();

    if (!category) {
      HD.safeAlert(alertBox, 'Please choose a category for your complaint.');
      return;
    }
    if (subject.length < 4) {
      HD.safeAlert(alertBox, 'Subject must be at least 4 characters long.');
      return;
    }
    if (description.length < 10) {
      HD.safeAlert(alertBox, 'Description must be at least 10 characters long.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting...';
    try {
      let result;
      if (chosenFile) {
        const fd = new FormData();
        fd.append('category', category);
        fd.append('subject', subject);
        fd.append('description', description);
        if (!priorityField.classList.contains('hidden')) {
          fd.append('priority', prioritySelect.value);
        }
        fd.append('attachment', chosenFile);
        result = await HD.request('/api/tickets', { method: 'POST', body: fd });
      } else {
        const payload = { category, subject, description };
        if (!priorityField.classList.contains('hidden')) {
          payload.priority = prioritySelect.value;
        }
        result = await HD.request('/api/tickets', { method: 'POST', body: payload });
      }

      const num = result.ticket.ticket_number;
      window.location.href = `/ticket-details.html?id=${encodeURIComponent(num)}&created=1`;
    } catch (err) {
      HD.safeAlert(alertBox, err.message || 'Could not submit ticket.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Ticket';
    }
  });
})();
