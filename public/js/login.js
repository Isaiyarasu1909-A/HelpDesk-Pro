(function () {
  'use strict';

  const form = document.getElementById('login-form');
  const emailInput = document.getElementById('login-email');
  const passwordInput = document.getElementById('login-password');
  const alertBox = document.getElementById('login-alert');
  const submitBtn = document.getElementById('login-submit');

  function safeNextUrl() {
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next');
    if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
      return next;
    }
    return null;
  }

  HD.request('/api/auth/me')
    .then((data) => {
      if (data && data.user) {
        window.location.replace(safeNextUrl() || data.user.dashboard_url || '/requester-dashboard.html');
      }
    })
    .catch(() => {});

  document.querySelectorAll('.demo-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      emailInput.value = btn.getAttribute('data-email') || '';
      passwordInput.value = 'HelpDesk@123';
      HD.safeAlert(alertBox, '');
      emailInput.focus();
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(alertBox, '');

    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) {
      HD.safeAlert(alertBox, 'Please enter both your email address and password.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in...';
    try {
      const data = await HD.request('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      const dest = safeNextUrl() || data.user.dashboard_url || '/requester-dashboard.html';
      window.location.href = dest;
    } catch (err) {
      HD.safeAlert(alertBox, err.message || 'Sign in failed.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });
})();
