# HelpDesk Pro – Complaint and Support Ticket Management System

A complete full-stack web application implementing all **7 recommended pages**, core database tables, REST APIs, role-based access control (RBAC), controlled status transitions, overdue SLA alerts, support-agent workload tracking, attachment validation, in-app notifications, post-resolution feedback, and a timestamped audit trail.

> **Runtime Note:** Built with **Node.js (v22.5+/v24 built-in `node:sqlite`)** and zero external npm dependencies so it runs immediately with no MySQL or Maven installation required. A MySQL 8+ compatible DDL schema is included at [`database/mysql_schema.sql`](database/mysql_schema.sql) for team submission or migration.

## Quick Start

```bash
npm start
```

Open `http://127.0.0.1:3000` in your browser.

### Run Automated Tests

```bash
npm test
```

The test suite (`node:test`) covers:
- Authentication & privilege-escalation prevention on registration
- Role-based access control (RBAC) across requester, agent, team lead, and admin
- Ticket creation with unique `HD-XXXX` reference numbering
- Invalid and unauthorized status transitions (e.g. `Open → Resolved`, `Assigned → Resolved`, missing resolution note, agent reopening resolved tickets)
- Attachment security restrictions (allowlist extensions, MIME mismatch, magic-byte spoofing, empty/oversized files, access control on downloads)
- Ticket search & multi-filter queries (keyword, ticket number, category, priority, status, assigned agent, overdue)
- SLA deadline updates, overdue calculation, feedback rules, CSV export formula-injection protection, and audit trail logging

### Reset Demo Data

```bash
npm run seed:reset
npm start
```

## Demo Accounts

All seeded accounts share the password **`HelpDesk@123`**:

| Role | Name | Email | Default Page |
|---|---|---|---|
| Requester | Arun Kumar | `arun@helpdesk.local` | `requester-dashboard.html` |
| Requester | Meera Nair | `meera@helpdesk.local` | `requester-dashboard.html` |
| Support Agent | Priya Sharma | `priya@helpdesk.local` | `agent-dashboard.html` |
| Support Agent | Vikram Rao | `vikram@helpdesk.local` | `agent-dashboard.html` |
| Support Agent | Deepa Iyer | `deepa@helpdesk.local` | `agent-dashboard.html` |
| Team Lead | Karthik Menon | `karthik@helpdesk.local` | `admin-dashboard.html` |
| Administrator | Admin User | `admin@helpdesk.local` | `admin-dashboard.html` |

## Pages Implemented

1. **`login.html`** (`/login`) – Sign-in page with quick demo role fill buttons.
2. **`register.html`** (`/register`) – Requester registration (always assigns `requester` role server-side).
3. **`requester-dashboard.html`** (`/requester-dashboard`) – KPI summary cards and searchable requester ticket history.
4. **`create-ticket.html`** (`/create-ticket`) – Ticket submission form with category, subject, description, and optional drag-and-drop attachment (max 5 MB).
5. **`agent-dashboard.html`** (`/agent-dashboard`) – Support agent queue with SLA target status, overdue alerts, and team scope toggle for leads/admins.
6. **`ticket-details.html`** (`/ticket-details?id=HD-1001`) – Full ticket details, attachments, conversation thread, resolution notes, post-resolution star feedback, role-gated staff controls, status/assignment timelines, and audit trail.
7. **`admin-dashboard.html`** (`/admin-dashboard`) – Team Lead & Admin dashboard with overdue alert banner, support-agent workload bars, all-tickets table + assign modal, CSV export, analytics charts, category CRUD, configurable SLA rules, user/role management, and global audit trail.

## Status Workflow & Allowed Transitions

| From | Allowed Next Status | Permitted Roles | Notes |
|---|---|---|---|
| `Open` | `Assigned` | Team Lead, Admin | Performed via assignment (`PUT /api/tickets/:id/assign`) |
| `Assigned` | `In Progress`, `Waiting for Requester`, `Open` | Assigned Agent, Team Lead, Admin | Returning to `Open` requires Team Lead/Admin |
| `In Progress` | `Waiting for Requester`, `Resolved`, `Assigned` | Assigned Agent, Team Lead, Admin | Resolving requires a resolution note (min 5 chars) |
| `Waiting for Requester` | `In Progress`, `Resolved`, `Assigned` | Assigned Agent, Team Lead, Admin | Resolving requires a resolution note (min 5 chars) |
| `Resolved` | `In Progress` | Team Lead, Admin | Reopening requires a reason note (min 5 chars) |

## Database Tables

Core tables: `users`, `tickets`, `messages`, `attachments`, `assignments`, `status_history`.  
Supporting tables: `categories`, `sla_rules`, `audit_logs`, `notifications`, `feedback`, `sessions`, `meta`.

See [`database/mysql_schema.sql`](database/mysql_schema.sql) for the MySQL 8+ DDL.

## REST API Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/auth/register` | `POST` | Register requester account |
| `/api/auth/login` | `POST` | Sign in and start session |
| `/api/auth/logout` | `POST` | Sign out and revoke session |
| `/api/auth/me` | `GET` | Current authenticated user & unread count |
| `/api/tickets` | `POST` | Create ticket (JSON or `multipart/form-data`) |
| `/api/tickets` | `GET` | List role-scoped tickets with filters |
| `/api/tickets/search` | `GET` | Search tickets (alias of `/api/tickets`) |
| `/api/tickets/export` | `GET` | Export tickets as CSV (managers only) |
| `/api/tickets/:id` | `GET` | Ticket details, thread, history & audit trail |
| `/api/tickets/:id/assign` | `PUT` | Assign/reassign/unassign ticket (managers only) |
| `/api/tickets/:id/priority` | `PUT` | Update priority & recompute SLA due date |
| `/api/tickets/:id/status` | `PUT` | Validated status transition |
| `/api/tickets/:id/messages` | `POST` | Add comment or resolution note |
| `/api/tickets/:id/attachments` | `POST` | Upload validated attachment |
| `/api/attachments/:id/download` | `GET` | Download authorized attachment |
| `/api/tickets/:id/feedback` | `POST` | Submit 1–5 star feedback after resolution |
| `/api/dashboard` | `GET` | KPI counts, overdue alerts, workload & charts |
| `/api/notifications` | `GET` | List user notifications |
| `/api/categories` | `GET/POST/PUT/DELETE` | Manage ticket categories (Admin write) |
| `/api/sla-rules` | `GET/PUT` | Configure priority SLA deadlines (Admin write) |
| `/api/agents` | `GET` | List assignable support staff (managers only) |
| `/api/users` | `GET/POST` | Manage users (Admin only) |
| `/api/users/:id/role` | `PUT` | Update user role (Admin only) |
| `/api/audit-logs` | `GET` | Search global timestamped audit trail (managers only) |
