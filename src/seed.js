'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { hashPassword } = require('./security');
const { computeDueAt } = require('./rules');
const { withTransaction, getSlaMap } = require('./db');

function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

function seedIfEmpty(db, config) {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (existingUsers > 0) return false;

  // Fixed salt for seeded demo accounts so independent serverless instances agree on password_hash/version.
  // All registered and reset passwords always generate fresh random salts.
  const demoPasswordHash = hashPassword('HelpDesk@123', '48656c704465736b50726f5365656431');
  const slaMap = getSlaMap(db);

  withTransaction(db, () => {
    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const userCreated = hoursAgoIso(720);
    const arunId = Number(insertUser.run('Arun Kumar', 'arun@helpdesk.local', demoPasswordHash, 'requester', userCreated).lastInsertRowid);
    const meeraId = Number(insertUser.run('Meera Nair', 'meera@helpdesk.local', demoPasswordHash, 'requester', userCreated).lastInsertRowid);
    const priyaId = Number(insertUser.run('Priya Sharma', 'priya@helpdesk.local', demoPasswordHash, 'agent', userCreated).lastInsertRowid);
    const vikramId = Number(insertUser.run('Vikram Rao', 'vikram@helpdesk.local', demoPasswordHash, 'agent', userCreated).lastInsertRowid);
    const deepaId = Number(insertUser.run('Deepa Iyer', 'deepa@helpdesk.local', demoPasswordHash, 'agent', userCreated).lastInsertRowid);
    const karthikId = Number(insertUser.run('Karthik Menon', 'karthik@helpdesk.local', demoPasswordHash, 'team_lead', userCreated).lastInsertRowid);
    const adminId = Number(insertUser.run('Admin User', 'admin@helpdesk.local', demoPasswordHash, 'admin', userCreated).lastInsertRowid);

    const byId = {
      [arunId]: { user_id: arunId, name: 'Arun Kumar', role: 'requester' },
      [meeraId]: { user_id: meeraId, name: 'Meera Nair', role: 'requester' },
      [priyaId]: { user_id: priyaId, name: 'Priya Sharma', role: 'agent' },
      [vikramId]: { user_id: vikramId, name: 'Vikram Rao', role: 'agent' },
      [deepaId]: { user_id: deepaId, name: 'Deepa Iyer', role: 'agent' },
      [karthikId]: { user_id: karthikId, name: 'Karthik Menon', role: 'team_lead' },
      [adminId]: { user_id: adminId, name: 'Admin User', role: 'admin' },
    };

    const insertTicket = db.prepare(`
      INSERT INTO tickets (
        ticket_number, user_id, assigned_agent_id, category, subject, description,
        priority, status, resolution_note, due_at, created_at, updated_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertHistory = db.prepare(`
      INSERT INTO status_history (ticket_id, old_status, new_status, changed_by, note, changed_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const insertAssign = db.prepare(`
      INSERT INTO assignments (ticket_id, agent_id, assigned_by, note, assigned_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertMsg = db.prepare(`
      INSERT INTO messages (ticket_id, sender_id, message, is_resolution_note, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (ticket_id, ticket_number, actor_id, actor_name, actor_role, action, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertNotif = db.prepare(`
      INSERT INTO notifications (user_id, ticket_id, ticket_number, title, message, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const insertFeedback = db.prepare(`
      INSERT INTO feedback (ticket_id, user_id, rating, comment, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    const seeds = [
      {
        num: 'HD-1001',
        userId: arunId,
        agentId: priyaId,
        assignedBy: adminId,
        category: 'Network & Wi-Fi',
        subject: 'College Wi-Fi not working in Block B',
        description: 'I cannot connect to the college Wi-Fi from the second-floor library. My laptop gets stuck on connecting and fails authentication.',
        priority: 'Medium',
        status: 'Resolved',
        resolutionNote: 'Cleared the stale RADIUS session and reset the Block B access point certificate. Verified successful login.',
        createdHrsAgo: 56,
        updatedHrsAgo: 44,
        resolvedHrsAgo: 44,
        transitions: [
          [null, 'Open', arunId, 'Ticket submitted by requester', 56],
          ['Open', 'Assigned', adminId, 'Assigned to Priya Sharma', 54],
          ['Assigned', 'In Progress', priyaId, 'Checking Block B access point logs', 52],
          ['In Progress', 'Waiting for Requester', priyaId, 'Requested exact authentication error text', 50],
          ['Waiting for Requester', 'In Progress', priyaId, 'Received error log; resetting RADIUS session', 47],
          ['In Progress', 'Resolved', priyaId, 'Cleared the stale RADIUS session and reset the Block B access point certificate. Verified successful login.', 44],
        ],
        messages: [
          [arunId, 'My Wi-Fi is not connecting from the Block B reading hall.', 0, 55.5],
          [priyaId, 'Please share the error message displayed on your screen.', 0, 50],
          [arunId, 'It says "authentication failed" after trying for about 15 seconds. I attached the connection log.', 0, 48],
          [priyaId, 'The issue has been corrected by clearing your stale RADIUS session and refreshing the AP certificate. Please try connecting again.', 1, 44],
        ],
        feedback: { rating: 5, comment: 'Very fast troubleshooting and clear communication!', hrsAgo: 42 },
        sampleAttachment: {
          fileName: 'wifi-error-log.txt',
          content: '2026-12-26 08:12:04 WLAN: Connecting to Campus-WiFi-5G\n2026-12-26 08:12:19 EAP: Authentication failed (timeout code 0x800705B4)\n2026-12-26 08:12:20 DHCP: Disconnected\n',
        },
      },
      {
        num: 'HD-1002',
        userId: meeraId,
        agentId: null,
        category: 'Hardware & Devices',
        subject: 'Lab 3 projector HDMI showing no signal',
        description: 'The ceiling-mounted projector in Computer Lab 3 displays "No Signal" when connected to both the podium PC and faculty laptops.',
        priority: 'High',
        status: 'Open',
        createdHrsAgo: 20, // High SLA 12h -> Overdue!
        updatedHrsAgo: 20,
        transitions: [
          [null, 'Open', meeraId, 'Ticket submitted by requester', 20],
        ],
        messages: [],
      },
      {
        num: 'HD-1003',
        userId: arunId,
        agentId: vikramId,
        assignedBy: karthikId,
        category: 'Account & Access',
        subject: 'Student portal login rejects valid credentials',
        description: 'After the weekend maintenance window, the exam portal rejects my credentials even though campus email still accepts the same password.',
        priority: 'Critical',
        status: 'In Progress',
        createdHrsAgo: 9, // Critical SLA 4h -> Overdue!
        updatedHrsAgo: 2,
        transitions: [
          [null, 'Open', arunId, 'Ticket submitted by requester', 9],
          ['Open', 'Assigned', karthikId, 'Escalated and assigned to Vikram Rao', 8],
          ['Assigned', 'In Progress', vikramId, 'Inspecting SSO directory sync mismatch', 6],
        ],
        messages: [
          [vikramId, 'I reproduced an LDAP sync delay affecting several accounts created in 2024. Running a targeted resync now.', 0, 2],
        ],
      },
      {
        num: 'HD-1004',
        userId: meeraId,
        agentId: priyaId,
        assignedBy: adminId,
        category: 'Billing & Fees',
        subject: 'Semester fee deducted but receipt not generated',
        description: 'UPI payment completed successfully yesterday evening, but the fee portal still shows status as Pending and no PDF receipt is available.',
        priority: 'High',
        status: 'Waiting for Requester',
        createdHrsAgo: 10,
        updatedHrsAgo: 3,
        transitions: [
          [null, 'Open', meeraId, 'Ticket submitted by requester', 10],
          ['Open', 'Assigned', adminId, 'Assigned to Priya Sharma', 9],
          ['Assigned', 'In Progress', priyaId, 'Checking payment gateway webhook logs', 6],
          ['In Progress', 'Waiting for Requester', priyaId, 'Requested UTR / bank transaction reference number', 3],
        ],
        messages: [
          [priyaId, 'Could you please share the 12-digit UTR / transaction reference number from your UPI app so we can reconcile with the payment gateway?', 0, 3],
        ],
      },
      {
        num: 'HD-1005',
        userId: arunId,
        agentId: deepaId,
        assignedBy: adminId,
        category: 'Hardware & Devices',
        subject: 'Library PC #14 shows blue screen on boot',
        description: 'Workstation 14 in the digital library crashes with CRITICAL_PROCESS_DIED before reaching the Windows sign-in screen.',
        priority: 'Medium',
        status: 'Assigned',
        createdHrsAgo: 14,
        updatedHrsAgo: 12,
        transitions: [
          [null, 'Open', arunId, 'Ticket submitted by requester', 14],
          ['Open', 'Assigned', adminId, 'Assigned to Deepa Iyer', 12],
        ],
        messages: [],
      },
      {
        num: 'HD-1006',
        userId: meeraId,
        agentId: deepaId,
        assignedBy: karthikId,
        category: 'Software & Email',
        subject: 'Institutional email quota warning at 98%',
        description: 'My departmental mailbox shows 98% usage and I cannot receive large project attachments. Requesting archive guidance or quota upgrade.',
        priority: 'Low',
        status: 'In Progress',
        createdHrsAgo: 30,
        updatedHrsAgo: 11,
        transitions: [
          [null, 'Open', meeraId, 'Ticket submitted by requester', 30],
          ['Open', 'Assigned', karthikId, 'Assigned to Deepa Iyer', 25],
          ['Assigned', 'In Progress', deepaId, 'Reviewing mailbox quota tier and archive options', 11],
        ],
        messages: [
          [deepaId, 'I have initiated a quota increase request to 15 GB and will confirm once the mail server applies it.', 0, 11],
        ],
      },
      {
        num: 'HD-1007',
        userId: arunId,
        agentId: null,
        category: 'Network & Wi-Fi',
        subject: 'Hostel Block A router drops every 10 minutes',
        description: 'All rooms on the 3rd floor of Hostel Block A lose internet connectivity briefly every 10 minutes since last night.',
        priority: 'Critical',
        status: 'Open',
        createdHrsAgo: 6, // Critical SLA 4h -> Overdue!
        updatedHrsAgo: 6,
        transitions: [
          [null, 'Open', arunId, 'Ticket submitted by requester', 6],
        ],
        messages: [],
      },
      {
        num: 'HD-1008',
        userId: meeraId,
        agentId: vikramId,
        assignedBy: karthikId,
        category: 'Account & Access',
        subject: 'Request access to GitLab capstone repository',
        description: 'Our 4-member project group needs Developer access to the department GitLab group for HelpDesk Pro submissions.',
        priority: 'Medium',
        status: 'Assigned',
        createdHrsAgo: 5,
        updatedHrsAgo: 4,
        transitions: [
          [null, 'Open', meeraId, 'Ticket submitted by requester', 5],
          ['Open', 'Assigned', karthikId, 'Assigned to Vikram Rao', 4],
        ],
        messages: [],
      },
      {
        num: 'HD-1009',
        userId: arunId,
        agentId: vikramId,
        assignedBy: adminId,
        category: 'Facilities',
        subject: 'Air conditioning leaking in Seminar Hall B',
        description: 'Water is dripping from the rear wall AC unit near row F in Seminar Hall B. A bucket has been placed temporarily.',
        priority: 'High',
        status: 'Waiting for Requester',
        createdHrsAgo: 8,
        updatedHrsAgo: 2.5,
        transitions: [
          [null, 'Open', arunId, 'Ticket submitted by requester', 8],
          ['Open', 'Assigned', adminId, 'Assigned to Vikram Rao', 7],
          ['Assigned', 'In Progress', vikramId, 'Dispatched maintenance technician', 5],
          ['In Progress', 'Waiting for Requester', vikramId, 'Asked when the hall is free for drain-line replacement', 2.5],
        ],
        messages: [
          [vikramId, 'Maintenance can replace the drain pipe today. Please confirm the next free 1-hour slot in Seminar Hall B.', 0, 2.5],
        ],
      },
      {
        num: 'HD-1010',
        userId: meeraId,
        agentId: deepaId,
        assignedBy: adminId,
        category: 'General Inquiry',
        subject: 'Duplicate student ID card reprint status',
        description: 'I submitted the ID card reprint form at the admin desk last Monday and wanted to check if it is ready for pickup.',
        priority: 'Low',
        status: 'Resolved',
        resolutionNote: 'Confirmed with the registrar office that the reprinted ID card is ready for pickup at Counter 2 (9:30 AM – 4:00 PM).',
        createdHrsAgo: 96,
        updatedHrsAgo: 62,
        resolvedHrsAgo: 62,
        transitions: [
          [null, 'Open', meeraId, 'Ticket submitted by requester', 96],
          ['Open', 'Assigned', adminId, 'Assigned to Deepa Iyer', 84],
          ['Assigned', 'In Progress', deepaId, 'Checking status with registrar desk', 72],
          ['In Progress', 'Resolved', deepaId, 'Confirmed with the registrar office that the reprinted ID card is ready for pickup at Counter 2 (9:30 AM – 4:00 PM).', 62],
        ],
        messages: [
          [deepaId, 'Your reprinted ID card is printed and ready at Counter 2. Please bring your payment slip.', 1, 62],
        ],
        feedback: { rating: 4, comment: 'Thanks for checking with the office and letting me know.', hrsAgo: 58 },
      },
    ];

    for (const s of seeds) {
      const createdAt = hoursAgoIso(s.createdHrsAgo);
      const updatedAt = hoursAgoIso(s.updatedHrsAgo);
      const resolvedAt = s.resolvedHrsAgo != null ? hoursAgoIso(s.resolvedHrsAgo) : null;
      const dueAt = computeDueAt(createdAt, slaMap[s.priority] || 24);

      const ticketId = Number(
        insertTicket.run(
          s.num,
          s.userId,
          s.agentId,
          s.category,
          s.subject,
          s.description,
          s.priority,
          s.status,
          s.resolutionNote || null,
          dueAt,
          createdAt,
          updatedAt,
          resolvedAt
        ).lastInsertRowid
      );

      insertAudit.run(
        ticketId,
        s.num,
        s.userId,
        byId[s.userId].name,
        byId[s.userId].role,
        'TICKET_CREATED',
        `Created ticket in "${s.category}" with priority "${s.priority}".`,
        createdAt
      );

      if (s.agentId) {
        const assignedTime = hoursAgoIso(s.transitions[1] ? s.transitions[1][4] : s.createdHrsAgo - 1);
        insertAssign.run(ticketId, s.agentId, s.assignedBy || adminId, `Initial assignment to ${byId[s.agentId].name}`, assignedTime);
        insertAudit.run(
          ticketId,
          s.num,
          s.assignedBy || adminId,
          byId[s.assignedBy || adminId].name,
          byId[s.assignedBy || adminId].role,
          'TICKET_ASSIGNED',
          `Assigned ticket to ${byId[s.agentId].name}.`,
          assignedTime
        );
      }

      for (const [oldSt, newSt, actorId, note, hrsAgo] of s.transitions) {
        const ts = hoursAgoIso(hrsAgo);
        insertHistory.run(ticketId, oldSt, newSt, actorId, note, ts);
        if (oldSt !== null) {
          insertAudit.run(
            ticketId,
            s.num,
            actorId,
            byId[actorId].name,
            byId[actorId].role,
            'STATUS_CHANGED',
            `Changed status from "${oldSt}" to "${newSt}".`,
            ts
          );
        }
      }

      for (const [senderId, msg, isResNote, hrsAgo] of s.messages) {
        const ts = hoursAgoIso(hrsAgo);
        insertMsg.run(ticketId, senderId, msg, isResNote, ts);
        insertAudit.run(
          ticketId,
          s.num,
          senderId,
          byId[senderId].name,
          byId[senderId].role,
          isResNote ? 'RESOLUTION_NOTE_ADDED' : 'COMMENT_ADDED',
          isResNote ? 'Added resolution note to conversation thread.' : 'Posted a comment on the ticket.',
          ts
        );
      }

      if (s.sampleAttachment) {
        fs.mkdirSync(config.uploadsDir, { recursive: true });
        const storedName = 'seed-wifi-error-log.txt';
        const fullPath = path.join(config.uploadsDir, storedName);
        fs.writeFileSync(fullPath, s.sampleAttachment.content, 'utf8');
        const size = Buffer.byteLength(s.sampleAttachment.content, 'utf8');
        db.prepare(`
          INSERT INTO attachments (ticket_id, uploaded_by, file_name, stored_name, file_path, mime_type, file_size, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(ticketId, s.userId, s.sampleAttachment.fileName, storedName, storedName, 'text/plain', size, hoursAgoIso(48));
        insertAudit.run(
          ticketId,
          s.num,
          s.userId,
          byId[s.userId].name,
          byId[s.userId].role,
          'ATTACHMENT_UPLOADED',
          `Uploaded attachment "${s.sampleAttachment.fileName}".`,
          hoursAgoIso(48)
        );
      }

      if (s.feedback) {
        const fbTs = hoursAgoIso(s.feedback.hrsAgo);
        insertFeedback.run(ticketId, s.userId, s.feedback.rating, s.feedback.comment, fbTs);
        insertAudit.run(
          ticketId,
          s.num,
          s.userId,
          byId[s.userId].name,
          byId[s.userId].role,
          'FEEDBACK_SUBMITTED',
          `Rated resolution ${s.feedback.rating}/5 stars.`,
          fbTs
        );
      }
    }

    // Seed helpful unread notifications for demo accounts
    insertNotif.run(arunId, 3, 'HD-1003', 'Update on HD-1003', 'Vikram Rao posted an update regarding LDAP sync.', 0, hoursAgoIso(2));
    insertNotif.run(arunId, 9, 'HD-1009', 'Action Needed: HD-1009', 'Status changed to Waiting for Requester — please confirm hall availability.', 0, hoursAgoIso(2.5));
    insertNotif.run(meeraId, 4, 'HD-1004', 'Action Needed: HD-1004', 'Priya Sharma requested your UTR transaction reference.', 0, hoursAgoIso(3));
    insertNotif.run(priyaId, 4, 'HD-1004', 'Waiting on Requester', 'HD-1004 is awaiting Meera Nair\'s UTR reference.', 0, hoursAgoIso(3));
    insertNotif.run(vikramId, 8, 'HD-1008', 'New Ticket Assigned', 'Karthik Menon assigned HD-1008 (GitLab access) to you.', 0, hoursAgoIso(4));
    insertNotif.run(deepaId, 5, 'HD-1005', 'New Ticket Assigned', 'Admin User assigned HD-1005 (Library PC #14) to you.', 0, hoursAgoIso(12));
    insertNotif.run(karthikId, 7, 'HD-1007', 'Critical Unassigned Ticket', 'HD-1007 (Hostel Block A router) is overdue and unassigned.', 0, hoursAgoIso(1.5));
    insertNotif.run(adminId, 2, 'HD-1002', 'Overdue Unassigned Ticket', 'HD-1002 (Lab 3 projector) has exceeded its SLA deadline.', 0, hoursAgoIso(1));

    db.prepare("UPDATE meta SET value = '1011' WHERE key = 'next_ticket_number'").run();
  });

  return true;
}

module.exports = { seedIfEmpty };
