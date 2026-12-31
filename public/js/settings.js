(async function () {
  'use strict';

  const auth = await HD.requireAuth();
  if (!auth) return;

  let currentUser = auth.user;

  const backBtnHtml = `<a href="${HD.escapeHtml(currentUser.dashboard_url || '/requester-dashboard.html')}" class="btn btn-secondary btn-sm">Back to Workspace</a>`;
  HDLayout.renderShell({
    user: currentUser,
    activePage: 'settings',
    title: 'Profile & Settings',
    subtitle: 'Manage your profile display, appearance, and workspace onboarding tour.',
    unreadCount: auth.unread_notifications,
    topbarActionsHtml: backBtnHtml,
  });

  // DOM refs
  const rolePill = document.getElementById('settings-role-pill');
  const avatarPreview = document.getElementById('settings-avatar-preview');
  const avatarFileInput = document.getElementById('avatar-file-input');
  const avatarRemoveBtn = document.getElementById('avatar-remove-btn');
  const profileForm = document.getElementById('profile-form');
  const profileNameInput = document.getElementById('profile-name');
  const profileEmailInput = document.getElementById('profile-email');
  const profileAlert = document.getElementById('profile-alert');
  const saveProfileBtn = document.getElementById('save-profile-btn');

  const themeLightBtn = document.getElementById('theme-light-btn');
  const themeDarkBtn = document.getElementById('theme-dark-btn');

  const autoTourCheckbox = document.getElementById('auto-tour-checkbox');
  const tourStatusPill = document.getElementById('tour-status-pill');
  const restartTourBtn = document.getElementById('restart-tour-btn');

  const accountDetailsKv = document.getElementById('account-details-kv');
  const pwdForm = document.getElementById('password-change-form');
  const pwdAlert = document.getElementById('password-alert');
  const currentPwdInput = document.getElementById('current-password');
  const newPwdInput = document.getElementById('new-password');
  const confirmPwdInput = document.getElementById('confirm-new-password');
  const changePwdBtn = document.getElementById('change-password-btn');

  function renderAvatar() {
    const savedPhoto = HD.getAvatar(currentUser.user_id);
    if (savedPhoto) {
      avatarPreview.innerHTML = `<img src="${savedPhoto}" alt="${HD.escapeHtml(currentUser.name)}">`;
      avatarRemoveBtn.classList.remove('hidden');
    } else {
      avatarPreview.textContent = HD.initials(currentUser.name);
      avatarRemoveBtn.classList.add('hidden');
    }
    HDLayout.syncSidebarProfile(currentUser);
  }

  function renderUserDetails() {
    rolePill.textContent = String(currentUser.role_label || currentUser.role).toUpperCase();
    profileNameInput.value = currentUser.name;
    profileEmailInput.value = currentUser.email;
    renderAvatar();

    accountDetailsKv.innerHTML = `
      <div><dt>Account ID</dt><dd class="mono">#${currentUser.user_id}</dd></div>
      <div><dt>Assigned Role</dt><dd>${HD.escapeHtml(currentUser.role_label)}</dd></div>
      <div><dt>Email Address</dt><dd>${HD.escapeHtml(currentUser.email)}</dd></div>
      <div><dt>Member Since</dt><dd class="tabular">${HD.escapeHtml(HD.formatDateTime(currentUser.created_at))}</dd></div>
    `;
  }

  function syncThemeButtons() {
    const theme = window.HDTheme ? window.HDTheme.get() : 'light';
    const isDark = theme === 'dark';
    themeLightBtn.classList.toggle('active', !isDark);
    themeDarkBtn.classList.toggle('active', isDark);
    themeLightBtn.setAttribute('aria-pressed', String(!isDark));
    themeDarkBtn.setAttribute('aria-pressed', String(isDark));
  }

  async function saveTheme(nextTheme) {
    if (window.HDTheme) window.HDTheme.set(nextTheme);
    syncThemeButtons();
    try {
      const data = await HD.request('/api/auth/preferences', {
        method: 'PUT',
        body: { theme: nextTheme },
      });
      currentUser = data.user;
      HD.showToast(`Switched to ${nextTheme === 'dark' ? 'Dark' : 'Light'} Mode.`, 'success');
    } catch (err) {
      HD.showToast(err.message || 'Saved locally, but could not sync theme.', 'warning');
    }
  }

  function syncTourUi(enabled) {
    autoTourCheckbox.checked = Boolean(enabled);
    tourStatusPill.textContent = enabled ? 'AUTOMATIC ON' : 'AUTOMATIC OFF';
    tourStatusPill.className = `badge ${enabled ? 'status-resolved' : 'badge-role'}`;
  }

  // Initial state
  renderUserDetails();
  syncThemeButtons();
  syncTourUi(currentUser.auto_tour);

  window.addEventListener('hd-theme-change', syncThemeButtons);

  // Avatar upload (local preview in browser, PNG/JPG/WEBP <= 2 MB)
  const ALLOWED_AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
  const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

  avatarFileInput.addEventListener('change', () => {
    HD.safeAlert(profileAlert, '');
    const file = avatarFileInput.files && avatarFileInput.files[0];
    if (!file) return;
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      HD.safeAlert(profileAlert, 'Please select a PNG, JPG, or WEBP image.');
      avatarFileInput.value = '';
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      HD.safeAlert(profileAlert, 'Profile photo must be 2 MB or smaller.');
      avatarFileInput.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        HD.safeAlert(profileAlert, 'Invalid image file.');
        return;
      }
      const saved = HD.setAvatar(currentUser.user_id, dataUrl);
      if (!saved) {
        HD.safeAlert(profileAlert, 'Browser storage is full. Please choose a smaller image.');
        return;
      }
      renderAvatar();
      HD.showToast('Profile photo preview updated.', 'success');
    };
    reader.readAsDataURL(file);
    avatarFileInput.value = '';
  });

  avatarRemoveBtn.addEventListener('click', () => {
    HD.clearAvatar(currentUser.user_id);
    renderAvatar();
    HD.showToast('Profile photo removed.', 'info');
  });

  // Save display name
  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(profileAlert, '');
    const name = profileNameInput.value.trim();
    if (name.length < 2 || name.length > 100) {
      HD.safeAlert(profileAlert, 'Display name must be between 2 and 100 characters.');
      return;
    }
    saveProfileBtn.disabled = true;
    saveProfileBtn.textContent = 'Saving…';
    try {
      const data = await HD.request('/api/auth/profile', {
        method: 'PUT',
        body: { name },
      });
      currentUser = data.user;
      renderUserDetails();
      HD.showToast('Profile updated successfully.', 'success');
    } catch (err) {
      HD.safeAlert(profileAlert, err.message || 'Could not save profile.');
    } finally {
      saveProfileBtn.disabled = false;
      saveProfileBtn.textContent = 'Save Profile';
    }
  });

  // Appearance segmented buttons
  themeLightBtn.addEventListener('click', () => {
    if (window.HDTheme.get() !== 'light') saveTheme('light');
  });
  themeDarkBtn.addEventListener('click', () => {
    if (window.HDTheme.get() !== 'dark') saveTheme('dark');
  });

  // Guided Tour preference
  autoTourCheckbox.addEventListener('change', async () => {
    const enabled = autoTourCheckbox.checked;
    syncTourUi(enabled);
    try {
      const data = await HD.request('/api/auth/preferences', {
        method: 'PUT',
        body: { auto_tour: enabled },
      });
      currentUser = data.user;
      HD.showToast(`Automatic guided tour ${enabled ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      syncTourUi(!enabled);
      HD.showToast(err.message || 'Could not save tour preference.', 'error');
    }
  });

  restartTourBtn.addEventListener('click', () => {
    HD.startTour(currentUser);
  });

  // Change password
  pwdForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(pwdAlert, '');
    const currentPassword = currentPwdInput.value;
    const newPassword = newPwdInput.value;
    const confirmPassword = confirmPwdInput.value;

    if (!currentPassword || !newPassword) {
      HD.safeAlert(pwdAlert, 'Please enter your current and new password.');
      return;
    }
    if (newPassword.length < 8) {
      HD.safeAlert(pwdAlert, 'New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      HD.safeAlert(pwdAlert, 'New passwords do not match.');
      return;
    }

    changePwdBtn.disabled = true;
    changePwdBtn.textContent = 'Updating…';
    try {
      const data = await HD.request('/api/auth/password', {
        method: 'PUT',
        body: { current_password: currentPassword, new_password: newPassword },
      });
      pwdForm.reset();
      HD.safeAlert(pwdAlert, data.message || 'Password updated successfully.', 'success');
      HD.showToast('Password updated.', 'success');
    } catch (err) {
      HD.safeAlert(pwdAlert, err.message || 'Could not update password.');
    } finally {
      changePwdBtn.disabled = false;
      changePwdBtn.textContent = 'Update Password';
    }
  });
})();
