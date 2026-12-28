/* HelpDesk Pro – Shared Authenticated App Shell (Sidebar, Topbar, Notifications) */
(function () {
  'use strict';

  function buildNavItems(user) {
    const items = [];
    if (user.role === 'requester') {
      items.push({ href: '/requester-dashboard.html', label: 'My Tickets', icon: 'home', key: 'requester-dashboard' });
      items.push({ href: '/create-ticket.html', label: 'Create Ticket', icon: 'plus', key: 'create-ticket' });
    } else if (user.role === 'agent') {
      items.push({ href: '/agent-dashboard.html', label: 'Agent Queue', icon: 'inbox', key: 'agent-dashboard' });
      items.push({ href: '/requester-dashboard.html', label: 'My Submissions', icon: 'home', key: 'requester-dashboard' });
      items.push({ href: '/create-ticket.html', label: 'Create Ticket', icon: 'plus', key: 'create-ticket' });
    } else {
      items.push({ href: '/admin-dashboard.html', label: user.role === 'admin' ? 'Admin Dashboard' : 'Team Dashboard', icon: 'shield', key: 'admin-dashboard' });
      items.push({ href: '/agent-dashboard.html', label: 'Agent Queue', icon: 'inbox', key: 'agent-dashboard' });
      items.push({ href: '/requester-dashboard.html', label: 'My Submissions', icon: 'home', key: 'requester-dashboard' });
      items.push({ href: '/create-ticket.html', label: 'Create Ticket', icon: 'plus', key: 'create-ticket' });
    }
    return items;
  }

  function renderShell({ user, activePage, title, unreadCount = 0, topbarActionsHtml = '' }) {
    const sidebarHost = document.getElementById('app-sidebar');
    const topbarHost = document.getElementById('app-topbar');
    const backdrop = document.getElementById('sidebar-backdrop');

    if (sidebarHost) {
      const navHtml = buildNavItems(user)
        .map(
          (item) => `
          <a href="${HD.escapeHtml(item.href)}" class="nav-link${activePage === item.key ? ' active' : ''}">
            ${HD.icon(item.icon)}
            <span>${HD.escapeHtml(item.label)}</span>
          </a>`
        )
        .join('');

      sidebarHost.innerHTML = `
        <a href="${HD.escapeHtml(user.dashboard_url || '/')}" class="sidebar-brand">
          <span class="brand-mark">${HD.icon('headset')}</span>
          <span>
            HelpDesk Pro
            <span class="brand-subtitle">Ticket Management</span>
          </span>
        </a>
        <nav class="sidebar-nav" aria-label="Primary navigation">
          <div class="nav-section-label">Workspace</div>
          ${navHtml}
        </nav>
        <div class="sidebar-footer">
          <span class="avatar ${HD.roleAvatarClass(user.role)}">${HD.escapeHtml(HD.initials(user.name))}</span>
          <div class="sidebar-user-meta">
            <div class="sidebar-user-name">${HD.escapeHtml(user.name)}</div>
            <div class="sidebar-user-role">${HD.escapeHtml(user.role_label)}</div>
          </div>
          <button type="button" class="btn-icon" id="hd-logout-btn" title="Sign out" aria-label="Sign out">
            ${HD.icon('logout')}
          </button>
        </div>
      `;
    }

    if (topbarHost) {
      topbarHost.innerHTML = `
        <div class="topbar-left">
          <button type="button" class="menu-btn" id="hd-menu-btn" aria-label="Toggle navigation menu">
            ${HD.icon('menu')}
          </button>
          <h1 class="topbar-title">${HD.escapeHtml(title)}</h1>
        </div>
        <div class="topbar-right">
          ${topbarActionsHtml}
          <div class="notif-wrap">
            <button type="button" class="btn-icon" id="hd-notif-btn" aria-label="Notifications" aria-expanded="false">
              ${HD.icon('bell')}
              <span class="notif-badge${unreadCount > 0 ? '' : ' hidden'}" id="hd-notif-badge">${unreadCount > 9 ? '9+' : unreadCount}</span>
            </button>
            <div class="notif-panel hidden" id="hd-notif-panel" role="region" aria-label="Notifications">
              <div class="notif-header">
                <strong>Notifications</strong>
                <button type="button" class="btn btn-ghost btn-sm" id="hd-notif-read-all">Mark all read</button>
              </div>
              <div class="notif-list" id="hd-notif-list">
                <div class="empty-state small">Loading...</div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const menuBtn = document.getElementById('hd-menu-btn');
    const closeDrawer = () => {
      if (sidebarHost) sidebarHost.classList.remove('open');
      if (backdrop) backdrop.classList.remove('open');
    };
    if (menuBtn && sidebarHost && backdrop) {
      menuBtn.addEventListener('click', () => {
        sidebarHost.classList.toggle('open');
        backdrop.classList.toggle('open');
      });
      backdrop.addEventListener('click', closeDrawer);
    }

    const logoutBtn = document.getElementById('hd-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await HD.request('/api/auth/logout', { method: 'POST' });
        } finally {
          window.location.href = '/login.html';
        }
      });
    }

    const notifBtn = document.getElementById('hd-notif-btn');
    const notifPanel = document.getElementById('hd-notif-panel');
    const notifList = document.getElementById('hd-notif-list');
    const notifBadge = document.getElementById('hd-notif-badge');
    const readAllBtn = document.getElementById('hd-notif-read-all');

    function updateBadge(count) {
      if (!notifBadge) return;
      if (count > 0) {
        notifBadge.textContent = count > 9 ? '9+' : String(count);
        notifBadge.classList.remove('hidden');
      } else {
        notifBadge.classList.add('hidden');
      }
    }

    async function loadNotifications() {
      try {
        const data = await HD.request('/api/notifications');
        updateBadge(data.unread_count);
        if (!data.notifications.length) {
          notifList.innerHTML = '<div class="empty-state small">You are all caught up.</div>';
          return;
        }
        notifList.innerHTML = data.notifications
          .map(
            (n) => `
            <a class="notif-item${n.is_read ? '' : ' unread'}" data-notif-id="${n.notification_id}" href="${n.ticket_number ? `/ticket-details.html?id=${encodeURIComponent(n.ticket_number)}` : '#'}">
              <strong>${HD.escapeHtml(n.title)}</strong>
              <p>${HD.escapeHtml(n.message)}</p>
              <span>${HD.escapeHtml(HD.formatRelativeTime(n.created_at))}</span>
            </a>`
          )
          .join('');
        notifList.querySelectorAll('[data-notif-id]').forEach((el) => {
          el.addEventListener('click', () => {
            const id = el.getAttribute('data-notif-id');
            HD.request(`/api/notifications/${id}/read`, { method: 'PUT' }).catch(() => {});
          });
        });
      } catch {
        notifList.innerHTML = '<div class="empty-state small">Could not load notifications.</div>';
      }
    }

    if (notifBtn && notifPanel) {
      notifBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = !notifPanel.classList.contains('hidden');
        notifPanel.classList.toggle('hidden', isOpen);
        notifBtn.setAttribute('aria-expanded', String(!isOpen));
        if (!isOpen) loadNotifications();
      });

      document.addEventListener('click', (e) => {
        if (!notifPanel.classList.contains('hidden') && !notifPanel.contains(e.target) && e.target !== notifBtn) {
          notifPanel.classList.add('hidden');
          notifBtn.setAttribute('aria-expanded', 'false');
        }
      });

      if (readAllBtn) {
        readAllBtn.addEventListener('click', async () => {
          await HD.request('/api/notifications/read-all', { method: 'PUT' });
          updateBadge(0);
          await loadNotifications();
        });
      }
    }

    return { updateNotificationBadge: updateBadge };
  }

  window.HDLayout = { renderShell };
})();
