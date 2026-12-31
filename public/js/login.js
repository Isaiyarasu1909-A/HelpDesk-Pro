(function () {
  'use strict';

  const form = document.getElementById('login-form');
  const emailInput = document.getElementById('login-email');
  const passwordInput = document.getElementById('login-password');
  const rememberInput = document.getElementById('login-remember');
  const alertBox = document.getElementById('login-alert');
  const submitBtn = document.getElementById('login-submit');
  const togglePwdBtn = document.getElementById('toggle-password-btn');
  const eyeOpen = document.getElementById('eye-icon-open');
  const eyeClosed = document.getElementById('eye-icon-closed');

  const dotSignin = document.getElementById('dot-signin');
  const dotDemo = document.getElementById('dot-demo');
  const panelSignin = document.getElementById('panel-signin');
  const panelDemo = document.getElementById('panel-demo');
  const toggleDemoLink = document.getElementById('toggle-demo-link');
  const backToSigninBtn = document.getElementById('back-to-signin-btn');

  const forgotDialog = document.getElementById('forgot-dialog');
  const openForgotBtn = document.getElementById('open-forgot-btn');
  const forgotCloseBtn = document.getElementById('forgot-close-btn');
  const forgotAlert = document.getElementById('forgot-alert');
  const forgotReqForm = document.getElementById('forgot-request-form');
  const forgotResetForm = document.getElementById('forgot-reset-form');
  const forgotEmailInput = document.getElementById('forgot-email');
  const forgotDemoBox = document.getElementById('forgot-demo-box');
  const forgotSendBtn = document.getElementById('forgot-send-btn');
  const forgotResetBtn = document.getElementById('forgot-reset-btn');
  const forgotBackBtn = document.getElementById('forgot-back-btn');
  const resetCodeInput = document.getElementById('reset-code');
  const resetNewPwdInput = document.getElementById('reset-new-password');
  const resetConfirmPwdInput = document.getElementById('reset-confirm-password');

  let resetTargetEmail = '';

  function safeNextUrl() {
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next');
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
      return next;
    }
    return null;
  }

  function resolvePostLoginUrl(user) {
    const fallback = user.dashboard_url || '/requester-dashboard.html';
    const next = safeNextUrl();
    if (!next) return fallback;
    if (next.startsWith('/ticket-details.html') || next.startsWith('/create-ticket.html')) {
      return next;
    }
    if (next.startsWith('/admin-dashboard.html') && (user.role === 'admin' || user.role === 'team_lead')) {
      return next;
    }
    if (next.startsWith('/agent-dashboard.html') && user.role === 'agent') {
      return next;
    }
    if (next.startsWith('/requester-dashboard.html') && user.role === 'requester') {
      return next;
    }
    return fallback;
  }

  function replayFade(el) {
    el.classList.remove('login-panel-anim');
    void el.offsetWidth;
    el.classList.add('login-panel-anim');
  }

  // Live IST date & time pill
  const clockEl = document.getElementById('login-clock-text');
  function updateClock() {
    const now = new Date();
    const datePart = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }).format(now);
    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
      .format(now)
      .toLowerCase();
    clockEl.textContent = `${datePart} · ${timePart} IST`;
  }
  updateClock();
  window.setInterval(updateClock, 1000);

  // Check active session
  HD.request('/api/auth/me')
    .then((data) => {
      if (data && data.user) {
        window.location.replace(safeNextUrl() || data.user.dashboard_url || '/requester-dashboard.html');
      }
    })
    .catch(() => {});

  // Smooth panel switcher (Sign In <-> Quick Demo Accounts)
  function showPanel(mode) {
    const isDemo = mode === 'demo';
    const target = isDemo ? panelDemo : panelSignin;
    panelSignin.classList.toggle('hidden', isDemo);
    panelDemo.classList.toggle('hidden', !isDemo);
    replayFade(target);
    dotSignin.classList.toggle('active', !isDemo);
    dotDemo.classList.toggle('active', isDemo);
    dotSignin.setAttribute('aria-selected', String(!isDemo));
    dotDemo.setAttribute('aria-selected', String(isDemo));
    toggleDemoLink.textContent = isDemo ? 'Sign in form' : 'Demo accounts';
  }

  dotSignin.addEventListener('click', () => showPanel('signin'));
  dotDemo.addEventListener('click', () => showPanel('demo'));
  backToSigninBtn.addEventListener('click', () => showPanel('signin'));
  toggleDemoLink.addEventListener('click', () => {
    showPanel(panelDemo.classList.contains('hidden') ? 'demo' : 'signin');
  });

  // Show/hide password toggle
  togglePwdBtn.addEventListener('click', () => {
    const showing = passwordInput.type === 'text';
    passwordInput.type = showing ? 'password' : 'text';
    togglePwdBtn.setAttribute('aria-pressed', String(!showing));
    togglePwdBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    eyeOpen.classList.toggle('hidden', !showing);
    eyeClosed.classList.toggle('hidden', showing);
  });

  // Demo role fill buttons
  document.querySelectorAll('.demo-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      emailInput.value = btn.getAttribute('data-email') || '';
      passwordInput.value = 'HelpDesk@123';
      HD.safeAlert(alertBox, '');
      showPanel('signin');
      submitBtn.focus();
    });
  });

  // Submit Sign In
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(alertBox, '');

    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const remember = rememberInput.checked;

    if (!email || !password) {
      HD.safeAlert(alertBox, 'Please enter both your login ID (email) and password.');
      return;
    }

    submitBtn.disabled = true;
    const originalLabel = submitBtn.querySelector('span').textContent;
    submitBtn.querySelector('span').textContent = 'Signing in…';
    try {
      const data = await HD.request('/api/auth/login', {
        method: 'POST',
        body: { email, password, remember },
      });
      if (window.HDTheme && data.user && data.user.theme) {
        window.HDTheme.set(data.user.theme);
      }
      try {
        if (data.user && data.user.auto_tour) {
          window.sessionStorage.setItem('hd_show_tour', '1');
        } else {
          window.sessionStorage.removeItem('hd_show_tour');
        }
      } catch {
        // Ignore sessionStorage errors
      }
      const dest = resolvePostLoginUrl(data.user);
      window.location.href = dest;
    } catch (err) {
      HD.safeAlert(alertBox, err.message || 'Sign in failed.');
      submitBtn.disabled = false;
      submitBtn.querySelector('span').textContent = originalLabel;
    }
  });

  // Forgot Password flow
  function resetForgotDialog() {
    HD.safeAlert(forgotAlert, '');
    forgotDemoBox.classList.add('hidden');
    forgotDemoBox.textContent = '';
    forgotReqForm.classList.remove('hidden');
    forgotResetForm.classList.add('hidden');
    replayFade(forgotReqForm);
    forgotEmailInput.value = emailInput.value.trim();
    resetCodeInput.value = '';
    resetNewPwdInput.value = '';
    resetConfirmPwdInput.value = '';
    forgotSendBtn.disabled = false;
    forgotSendBtn.textContent = 'Send Verification Code';
    forgotResetBtn.disabled = false;
    forgotResetBtn.textContent = 'Update Password';
  }

  openForgotBtn.addEventListener('click', () => {
    resetForgotDialog();
    forgotDialog.showModal();
    forgotEmailInput.focus();
  });

  forgotCloseBtn.addEventListener('click', () => forgotDialog.close());
  forgotBackBtn.addEventListener('click', () => {
    HD.safeAlert(forgotAlert, '');
    forgotResetForm.classList.add('hidden');
    forgotReqForm.classList.remove('hidden');
    replayFade(forgotReqForm);
    forgotEmailInput.focus();
  });

  forgotReqForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(forgotAlert, '');
    const email = forgotEmailInput.value.trim();
    if (!email) {
      HD.safeAlert(forgotAlert, 'Please enter your registered email address.');
      return;
    }

    forgotSendBtn.disabled = true;
    forgotSendBtn.textContent = 'Generating code…';
    try {
      const data = await HD.request('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      resetTargetEmail = email;
      forgotReqForm.classList.add('hidden');
      forgotResetForm.classList.remove('hidden');
      replayFade(forgotResetForm);

      if (data.demo_mode && data.demo_reset_code) {
        forgotDemoBox.textContent = `Demo Mode (email server not configured) — Your 6-digit reset code is ${data.demo_reset_code}. It expires in 15 minutes.`;
        forgotDemoBox.classList.remove('hidden');
      } else {
        forgotDemoBox.textContent = data.message;
        forgotDemoBox.classList.remove('hidden');
      }
      resetCodeInput.focus();
    } catch (err) {
      HD.safeAlert(forgotAlert, err.message || 'Could not process reset request.');
    } finally {
      forgotSendBtn.disabled = false;
      forgotSendBtn.textContent = 'Send Verification Code';
    }
  });

  forgotResetForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(forgotAlert, '');
    const code = resetCodeInput.value.trim();
    const newPassword = resetNewPwdInput.value;
    const confirmPassword = resetConfirmPwdInput.value;

    if (!/^\d{6}$/.test(code)) {
      HD.safeAlert(forgotAlert, 'Please enter the 6-digit numeric verification code.');
      return;
    }
    if (newPassword.length < 8) {
      HD.safeAlert(forgotAlert, 'New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      HD.safeAlert(forgotAlert, 'New passwords do not match.');
      return;
    }

    forgotResetBtn.disabled = true;
    forgotResetBtn.textContent = 'Updating…';
    try {
      const data = await HD.request('/api/auth/reset-password', {
        method: 'POST',
        body: {
          email: resetTargetEmail,
          code,
          new_password: newPassword,
        },
      });
      forgotDialog.close();
      emailInput.value = resetTargetEmail;
      passwordInput.value = '';
      HD.safeAlert(alertBox, data.message || 'Password updated. Sign in with your new password.', 'success');
      passwordInput.focus();
    } catch (err) {
      HD.safeAlert(forgotAlert, err.message || 'Could not reset password.');
    } finally {
      forgotResetBtn.disabled = false;
      forgotResetBtn.textContent = 'Update Password';
    }
  });
})();
