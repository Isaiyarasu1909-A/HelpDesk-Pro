'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

let server;
let baseUrl;
let tempDir;
let dbRef;

function extractCookie(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (raw.length > 0) return raw[0].split(';')[0];
  const single = res.headers.get('set-cookie');
  return single ? single.split(';')[0] : '';
}

async function api(urlPath, { method = 'GET', body, cookie = '', headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (cookie) reqHeaders.Cookie = cookie;
  let payload = body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    reqHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: reqHeaders,
    body: payload,
    redirect: 'manual',
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { res, status: res.status, data, cookie: extractCookie(res) };
}

async function loginAs(email, password = 'HelpDesk@123', { remember = false } = {}) {
  const result = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password, remember },
  });
  assert.equal(result.status, 200, `Login failed for ${email}: ${JSON.stringify(result.data)}`);
  assert.ok(result.cookie, 'Expected session cookie');
  return { cookie: result.cookie, user: result.data.user, setCookie: (result.res.headers.getSetCookie ? result.res.headers.getSetCookie()[0] : result.res.headers.get('set-cookie')) || '' };
}

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpdesk-test-'));
  const app = createApp({
    dataDir: path.join(tempDir, 'data'),
    uploadsDir: path.join(tempDir, 'uploads'),
    port: 0,
    host: '127.0.0.1',
  });
  server = app.server;
  dbRef = app.db;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  dbRef.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Authentication, self-registration role lock, logout, and CSRF origin guard', async () => {
  const unauth = await api('/api/tickets');
  assert.equal(unauth.status, 401);

  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'New Student',
      email: 'student.test@helpdesk.local',
      password: 'Password123!',
      role: 'admin', // Must be ignored!
    },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, 'requester');

  const me = await api('/api/auth/me', { cookie: reg.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'requester');

  // Cross-origin state change rejected
  const csrf = await api('/api/tickets', {
    method: 'POST',
    cookie: reg.cookie,
    headers: { Origin: 'https://evil.example' },
    body: { category: 'Technical Support', subject: 'Evil post', description: 'Should be blocked by origin check' },
  });
  assert.equal(csrf.status, 403);

  // Logout revokes session server-side
  const out = await api('/api/auth/logout', { method: 'POST', cookie: reg.cookie });
  assert.equal(out.status, 200);
  const afterOut = await api('/api/auth/me', { cookie: reg.cookie });
  assert.equal(afterOut.status, 401);

  // Remember me toggle controls persistent Max-Age cookie
  const nonRemember = await loginAs('student.test@helpdesk.local', 'Password123!', { remember: false });
  assert.equal(/Max-Age=/i.test(nonRemember.setCookie), false);
  const remembered = await loginAs('student.test@helpdesk.local', 'Password123!', { remember: true });
  assert.equal(/Max-Age=2592000/i.test(remembered.setCookie), true);

  // Forgot password -> Reset password -> Revokes old session -> Login with new password
  const forgot = await api('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'student.test@helpdesk.local' },
  });
  assert.equal(forgot.status, 200);
  assert.match(forgot.data.demo_reset_code, /^\d{6}$/);

  const badCode = await api('/api/auth/reset-password', {
    method: 'POST',
    body: {
      email: 'student.test@helpdesk.local',
      code: '000000',
      new_password: 'NewPassword456!',
    },
  });
  assert.equal(badCode.status, 400);

  const resetOk = await api('/api/auth/reset-password', {
    method: 'POST',
    body: {
      email: 'student.test@helpdesk.local',
      code: forgot.data.demo_reset_code,
      new_password: 'NewPassword456!',
    },
  });
  assert.equal(resetOk.status, 200);

  // Previous session invalidated after password reset
  assert.equal((await api('/api/auth/me', { cookie: remembered.cookie })).status, 401);

  // Single-use code cannot be reused
  const reuse = await api('/api/auth/reset-password', {
    method: 'POST',
    body: {
      email: 'student.test@helpdesk.local',
      code: forgot.data.demo_reset_code,
      new_password: 'AnotherPassword789!',
    },
  });
  assert.equal(reuse.status, 400);

  // Login works with new password
  const relogin = await loginAs('student.test@helpdesk.local', 'NewPassword456!');
  assert.equal(relogin.user.email, 'student.test@helpdesk.local');
});

test('Ticket creation generates unique HD-XXXX IDs and ignores requester privilege fields', async () => {
  const arun = await loginAs('arun@helpdesk.local');

  const t1 = await api('/api/tickets', {
    method: 'POST',
    cookie: arun.cookie,
    body: {
      category: 'Technical Support',
      subject: '=SUM(1,2) Printer jam in room 204',
      description: 'The laser printer keeps jamming whenever duplex printing is selected.',
      priority: 'Critical', // Should be ignored for requester
      status: 'Resolved', // Should be ignored
    },
  });
  assert.equal(t1.status, 201);
  assert.match(t1.data.ticket.ticket_number, /^HD-\d{4,}$/);
  assert.equal(t1.data.ticket.status, 'Open');
  assert.equal(t1.data.ticket.priority, 'Medium');
  assert.equal(t1.data.status_history.length, 1);
  assert.equal(t1.data.audit_logs.some((l) => l.action === 'TICKET_CREATED'), true);

  const t2 = await api('/api/tickets', {
    method: 'POST',
    cookie: arun.cookie,
    body: {
      category: 'Network & Wi-Fi',
      subject: 'VPN disconnects after 5 minutes',
      description: 'Campus VPN drops repeatedly on Windows 11 laptop.',
    },
  });
  assert.equal(t2.status, 201);
  assert.notEqual(t1.data.ticket.ticket_number, t2.data.ticket.ticket_number);
});

test('Role-based access control (RBAC) across requester, agent, team lead, and admin', async () => {
  const arun = await loginAs('arun@helpdesk.local');
  const meera = await loginAs('meera@helpdesk.local');
  const priya = await loginAs('priya@helpdesk.local');
  const karthik = await loginAs('karthik@helpdesk.local');
  const admin = await loginAs('admin@helpdesk.local');

  // Meera owns HD-1002; Arun cannot view it
  assert.equal((await api('/api/tickets/HD-1002', { cookie: arun.cookie })).status, 403);
  assert.equal((await api('/api/tickets/HD-1002', { cookie: meera.cookie })).status, 200);

  // HD-1003 is assigned to Vikram; Agent Priya cannot view or modify it
  assert.equal((await api('/api/tickets/HD-1003', { cookie: priya.cookie })).status, 403);
  assert.equal(
    (await api('/api/tickets/HD-1003/messages', {
      method: 'POST',
      cookie: priya.cookie,
      body: { message: 'Unauthorized agent note' },
    })).status,
    403
  );

  // Requesters cannot assign, change priority/status, or mark resolution notes
  assert.equal(
    (await api('/api/tickets/HD-1001/assign', { method: 'PUT', cookie: arun.cookie, body: { agent_id: priya.user.user_id } })).status,
    403
  );
  assert.equal(
    (await api('/api/tickets/HD-1002/priority', { method: 'PUT', cookie: meera.cookie, body: { priority: 'Critical' } })).status,
    403
  );
  assert.equal(
    (await api('/api/tickets/HD-1002/status', { method: 'PUT', cookie: meera.cookie, body: { status: 'In Progress' } })).status,
    403
  );
  assert.equal(
    (await api('/api/tickets/HD-1002/messages', {
      method: 'POST',
      cookie: meera.cookie,
      body: { message: 'Fake resolution', is_resolution_note: true },
    })).status,
    403
  );

  // Agent cannot access admin endpoints or assign tickets
  assert.equal((await api('/api/users', { cookie: priya.cookie })).status, 403);
  assert.equal((await api('/api/audit-logs', { cookie: priya.cookie })).status, 403);
  assert.equal((await api('/api/tickets/export', { cookie: priya.cookie })).status, 403);
  assert.equal(
    (await api('/api/tickets/HD-1002/assign', { method: 'PUT', cookie: priya.cookie, body: { agent_id: priya.user.user_id } })).status,
    403
  );

  // Team lead can view audit trail & assign, cannot manage users/categories/SLA
  assert.equal((await api('/api/audit-logs', { cookie: karthik.cookie })).status, 200);
  assert.equal((await api('/api/users', { cookie: karthik.cookie })).status, 403);
  assert.equal(
    (await api('/api/categories', { method: 'POST', cookie: karthik.cookie, body: { name: 'Blocked Cat' } })).status,
    403
  );
  assert.equal(
    (await api('/api/sla-rules/Critical', { method: 'PUT', cookie: karthik.cookie, body: { deadline_hours: 2 } })).status,
    403
  );

  // Admin can view users and cannot demote self
  assert.equal((await api('/api/users', { cookie: admin.cookie })).status, 200);
  assert.equal(
    (await api(`/api/users/${admin.user.user_id}/role`, { method: 'PUT', cookie: admin.cookie, body: { role: 'agent' } })).status,
    400
  );
});

test('Status transition validation enforces workflow rules and resolution notes', async () => {
  const arun = await loginAs('arun@helpdesk.local');
  const priya = await loginAs('priya@helpdesk.local');
  const karthik = await loginAs('karthik@helpdesk.local');

  const created = await api('/api/tickets', {
    method: 'POST',
    cookie: arun.cookie,
    body: {
      category: 'Software & Email',
      subject: 'Outlook sync stalled on desktop',
      description: 'Emails from today are not showing up in the desktop client.',
    },
  });
  const num = created.data.ticket.ticket_number;

  // Invalid transitions from Open
  assert.equal((await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: karthik.cookie, body: { status: 'Resolved', resolution_note: 'Skip all' } })).status, 400);
  assert.equal((await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: karthik.cookie, body: { status: 'In Progress' } })).status, 400);
  assert.equal((await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: karthik.cookie, body: { status: 'Waiting for Requester' } })).status, 400);
  assert.equal((await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: karthik.cookie, body: { status: 'Assigned' } })).status, 400);

  // Assign -> auto transitions Open -> Assigned
  const assigned = await api(`/api/tickets/${num}/assign`, {
    method: 'PUT',
    cookie: karthik.cookie,
    body: { agent_id: priya.user.user_id, note: 'Assigned for mail troubleshooting' },
  });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.data.ticket.status, 'Assigned');

  // Assigned -> Resolved directly must fail
  assert.equal(
    (await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: priya.cookie, body: { status: 'Resolved', resolution_note: 'Skipping in progress' } })).status,
    400
  );

  // Assigned -> In Progress
  const inProg = await api(`/api/tickets/${num}/status`, {
    method: 'PUT',
    cookie: priya.cookie,
    body: { status: 'In Progress', note: 'Checking OST cache' },
  });
  assert.equal(inProg.status, 200);
  assert.equal(inProg.data.ticket.status, 'In Progress');

  // Same status rejected
  assert.equal(
    (await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: priya.cookie, body: { status: 'In Progress' } })).status,
    400
  );

  // Resolve without note rejected
  assert.equal(
    (await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: priya.cookie, body: { status: 'Resolved', resolution_note: '' } })).status,
    400
  );

  // Resolve with note succeeds and appends resolution message
  const resolved = await api(`/api/tickets/${num}/status`, {
    method: 'PUT',
    cookie: priya.cookie,
    body: { status: 'Resolved', resolution_note: 'Rebuilt Outlook profile and verified live mail sync.' },
  });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.data.ticket.status, 'Resolved');
  assert.equal(resolved.data.messages.some((m) => m.is_resolution_note), true);

  // Agent cannot reopen resolved ticket; Team Lead can reopen to In Progress only
  assert.equal(
    (await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: priya.cookie, body: { status: 'In Progress', note: 'Need more work' } })).status,
    403
  );
  assert.equal(
    (await api(`/api/tickets/${num}/status`, { method: 'PUT', cookie: karthik.cookie, body: { status: 'Open', note: 'Invalid reopen target' } })).status,
    400
  );
  const reopened = await api(`/api/tickets/${num}/status`, {
    method: 'PUT',
    cookie: karthik.cookie,
    body: { status: 'In Progress', note: 'User reported issue recurred after restart.' },
  });
  assert.equal(reopened.status, 200);
  assert.equal(reopened.data.ticket.status, 'In Progress');
});

test('Attachment restrictions, magic-byte validation, download RBAC, and path traversal guard', async () => {
  const arun = await loginAs('arun@helpdesk.local');
  const meera = await loginAs('meera@helpdesk.local');

  // Disallowed extension (.html)
  const badExt = new FormData();
  badExt.append('category', 'Technical Support');
  badExt.append('subject', 'Bad html upload attempt');
  badExt.append('description', 'Testing blocked file extension handling on ticket submission.');
  badExt.append('attachment', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'xss.html');
  assert.equal((await api('/api/tickets', { method: 'POST', cookie: arun.cookie, body: badExt })).status, 400);

  // Spoofed PNG (invalid magic bytes)
  const fakePng = new FormData();
  fakePng.append('category', 'Technical Support');
  fakePng.append('subject', 'Spoofed png upload attempt');
  fakePng.append('description', 'Testing magic byte verification for disguised PNG files.');
  fakePng.append('attachment', new Blob(['not really a png'], { type: 'image/png' }), 'fake.png');
  assert.equal((await api('/api/tickets', { method: 'POST', cookie: arun.cookie, body: fakePng })).status, 400);

  // Oversized file (> 5 MB)
  const bigFile = new FormData();
  bigFile.append('category', 'Technical Support');
  bigFile.append('subject', 'Oversized attachment test');
  bigFile.append('description', 'Testing upload size limit enforcement.');
  bigFile.append('attachment', new Blob([Buffer.alloc(5 * 1024 * 1024 + 100, 0x41)], { type: 'text/plain' }), 'huge.txt');
  assert.equal((await api('/api/tickets', { method: 'POST', cookie: arun.cookie, body: bigFile })).status, 400);

  // Valid PNG attachment
  const validPngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const validForm = new FormData();
  validForm.append('category', 'Hardware & Devices');
  validForm.append('subject', 'Monitor flicker screenshot attached');
  validForm.append('description', 'Attached a valid PNG capture of the display flickering issue.');
  validForm.append('attachment', new Blob([validPngBytes], { type: 'image/png' }), 'flicker.png');
  const created = await api('/api/tickets', { method: 'POST', cookie: arun.cookie, body: validForm });
  assert.equal(created.status, 201);
  assert.equal(created.data.attachments.length, 1);

  const downloadUrl = created.data.attachments[0].download_url;
  const ownerDownload = await api(downloadUrl, { cookie: arun.cookie });
  assert.equal(ownerDownload.status, 200);
  assert.equal(ownerDownload.res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(ownerDownload.res.headers.get('content-disposition'), /attachment;/);

  // Another requester cannot download Arun's attachment
  const otherDownload = await api(downloadUrl, { cookie: meera.cookie });
  assert.equal(otherDownload.status, 403);

  // Static path traversal blocked
  const traversal = await api('/..%2Fsrc%2Fconfig.js');
  assert.ok([400, 403, 404].includes(traversal.status));
});

test('Search filters, dashboard workload, overdue alerts, feedback, SLA update, and CSV safety', async () => {
  const admin = await loginAs('admin@helpdesk.local');
  const meera = await loginAs('meera@helpdesk.local');
  const arun = await loginAs('arun@helpdesk.local');

  // Ticket number search
  const byNum = await api('/api/tickets/search?ticket_number=HD-1001', { cookie: admin.cookie });
  assert.equal(byNum.status, 200);
  assert.equal(byNum.data.tickets.length, 1);
  assert.equal(byNum.data.tickets[0].ticket_number, 'HD-1001');

  // Keyword + category + priority
  const byKeyword = await api('/api/tickets/search?q=projector&category=Hardware%20%26%20Devices&priority=High', { cookie: admin.cookie });
  assert.equal(byKeyword.status, 200);
  assert.equal(byKeyword.data.tickets.some((t) => t.ticket_number === 'HD-1002'), true);

  // Unassigned + overdue
  const unassignedOverdue = await api('/api/tickets?agent_id=unassigned&overdue=true', { cookie: admin.cookie });
  assert.equal(unassignedOverdue.status, 200);
  assert.ok(unassignedOverdue.data.tickets.length >= 2);

  // Dashboard metrics & workload
  const dash = await api('/api/dashboard', { cookie: admin.cookie });
  assert.equal(dash.status, 200);
  assert.ok(dash.data.summary.overdue >= 2);
  assert.ok(dash.data.workload.length >= 3);

  // Feedback validation: HD-1001 already rated (409), HD-1002 not resolved (400), Arun cannot rate Meera's HD-1010 (403)
  assert.equal((await api('/api/tickets/HD-1001/feedback', { method: 'POST', cookie: arun.cookie, body: { rating: 5 } })).status, 409);
  assert.equal((await api('/api/tickets/HD-1002/feedback', { method: 'POST', cookie: meera.cookie, body: { rating: 5 } })).status, 400);
  assert.equal((await api('/api/tickets/HD-1010/feedback', { method: 'POST', cookie: arun.cookie, body: { rating: 3 } })).status, 403);

  // Admin updates SLA rule -> updates DB and audit trail
  const slaUpdate = await api('/api/sla-rules/Low', { method: 'PUT', cookie: admin.cookie, body: { deadline_hours: 48 } });
  assert.equal(slaUpdate.status, 200);
  assert.equal(slaUpdate.data.sla_rules.find((r) => r.priority === 'Low').deadline_hours, 48);

  // CSV export neutralizes leading formula character ("=SUM(1,2)...")
  const csv = await api('/api/tickets/export', { cookie: admin.cookie });
  assert.equal(csv.status, 200);
  assert.match(csv.data, /'=SUM\(1,2\) Printer jam in room 204/);

  // Audit log includes SLA_UPDATED
  const audit = await api('/api/audit-logs?action=SLA_UPDATED', { cookie: admin.cookie });
  assert.equal(audit.status, 200);
  assert.ok(audit.data.audit_logs.length >= 1);
});

test('Signed session cookie works across separate cold serverless instances sharing sessionSecret', async () => {
  const sharedSecret = 'test-shared-secret-across-containers-1234567890';
  const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'helpdesk-c1-'));
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'helpdesk-c2-'));
  const app1 = createApp({ dataDir: path.join(dir1, 'data'), uploadsDir: path.join(dir1, 'uploads'), sessionSecret: sharedSecret, port: 0, host: '127.0.0.1' });
  const app2 = createApp({ dataDir: path.join(dir2, 'data'), uploadsDir: path.join(dir2, 'uploads'), sessionSecret: sharedSecret, port: 0, host: '127.0.0.1' });

  await new Promise((resolve) => app1.server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => app2.server.listen(0, '127.0.0.1', resolve));

  try {
    const url1 = `http://127.0.0.1:${app1.server.address().port}`;
    const url2 = `http://127.0.0.1:${app2.server.address().port}`;

    // Login on container 1 as Priya (agent)
    const loginRes = await fetch(`${url1}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'priya@helpdesk.local', password: 'HelpDesk@123' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = extractCookie(loginRes);
    assert.ok(cookie.includes('hd1.'), 'Expected signed hd1 session token');

    // Subsequent calls hitting container 2 (empty sessions table!) must succeed
    const me2 = await fetch(`${url2}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(me2.status, 200);
    const me2Json = await me2.json();
    assert.equal(me2Json.user.email, 'priya@helpdesk.local');

    const tickets2 = await fetch(`${url2}/api/tickets?scope=assigned`, { headers: { Cookie: cookie } });
    assert.equal(tickets2.status, 200);
    const tickets2Json = await tickets2.json();
    assert.ok(tickets2Json.tickets.length >= 1);

    // Tampered token rejected
    const badRes = await fetch(`${url2}/api/auth/me`, { headers: { Cookie: `${cookie}tampered` } });
    assert.equal(badRes.status, 401);
  } finally {
    await new Promise((resolve) => app1.server.close(resolve));
    await new Promise((resolve) => app2.server.close(resolve));
    app1.db.close();
    app2.db.close();
    fs.rmSync(dir1, { recursive: true, force: true });
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});

test('User profile, theme/tour preferences, and change password work per account', async () => {
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Settings Test User',
      email: 'settings.user@helpdesk.local',
      password: 'Password123!',
    },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.theme, 'light');
  assert.equal(reg.data.user.auto_tour, true);

  // Update display name
  const prof = await api('/api/auth/profile', {
    method: 'PUT',
    cookie: reg.cookie,
    body: { name: 'Settings Updated Name' },
  });
  assert.equal(prof.status, 200);
  assert.equal(prof.data.user.name, 'Settings Updated Name');
  const activeCookie = prof.cookie || reg.cookie;

  // Reject invalid theme
  assert.equal(
    (await api('/api/auth/preferences', { method: 'PUT', cookie: activeCookie, body: { theme: 'neon' } })).status,
    400
  );

  // Save dark theme + disable auto tour
  const pref = await api('/api/auth/preferences', {
    method: 'PUT',
    cookie: activeCookie,
    body: { theme: 'dark', auto_tour: false },
  });
  assert.equal(pref.status, 200);
  assert.equal(pref.data.user.theme, 'dark');
  assert.equal(pref.data.user.auto_tour, false);

  // Change password: wrong current rejected, valid succeeds & revokes old cookie
  assert.equal(
    (await api('/api/auth/password', {
      method: 'PUT',
      cookie: activeCookie,
      body: { current_password: 'WrongPassword', new_password: 'NewPassword789!' },
    })).status,
    400
  );

  const pwdOk = await api('/api/auth/password', {
    method: 'PUT',
    cookie: activeCookie,
    body: { current_password: 'Password123!', new_password: 'NewPassword789!' },
  });
  assert.equal(pwdOk.status, 200);
  assert.ok(pwdOk.cookie);

  // Old cookie invalidated because password version rotated
  assert.equal((await api('/api/auth/me', { cookie: activeCookie })).status, 401);

  // New cookie works and retains preferences + updated name
  const meAfter = await api('/api/auth/me', { cookie: pwdOk.cookie });
  assert.equal(meAfter.status, 200);
  assert.equal(meAfter.data.user.name, 'Settings Updated Name');
  assert.equal(meAfter.data.user.theme, 'dark');
  assert.equal(meAfter.data.user.auto_tour, false);
});
