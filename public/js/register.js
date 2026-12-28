(function () {
  'use strict';

  const form = document.getElementById('register-form');
  const nameInput = document.getElementById('reg-name');
  const emailInput = document.getElementById('reg-email');
  const passwordInput = document.getElementById('reg-password');
  const confirmInput = document.getElementById('reg-confirm');
  const alertBox = document.getElementById('register-alert');
  const submitBtn = document.getElementById('register-submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    HD.safeAlert(alertBox, '');

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const confirm = confirmInput.value;

    if (name.length < 2) {
      HD.safeAlert(alertBox, 'Please enter your full name (at least 2 characters).');
      return;
    }
    if (!email) {
      HD.safeAlert(alertBox, 'Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      HD.safeAlert(alertBox, 'Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirm) {
      HD.safeAlert(alertBox, 'Passwords do not match.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating account...';
    try {
      const data = await HD.request('/api/auth/register', {
        method: 'POST',
        body: { name, email, password },
      });
      window.location.href = data.user.dashboard_url || '/requester-dashboard.html';
    } catch (err) {
      HD.safeAlert(alertBox, err.message || 'Registration failed.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Account';
    }
  });
})();
