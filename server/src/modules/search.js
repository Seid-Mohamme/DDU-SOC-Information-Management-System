const router = require('express').Router();
const { ah } = require('../lib/util');
const { rows } = require('../db');
const { letterVisibleSql, taskVisibleSql, meetingVisibleSql, decisionVisibleSql } = require('../lib/access');
const { can } = require('../lib/permissions');
const { badRequest } = require('../lib/errors');

// RPT-02: global search that applies the same record-level rules as each module
router.get('/', ah(async (req, res) => {
  const q = String(req.query.q || '').trim(); if (q.length < 2) throw badRequest('Type at least 2 characters');
  const like = `%${q}%`; const U = req.user.id; const units = [...req.auth.unitIds].map(Number);
  const [letters, tasks, meetings, decisions, documents] = await Promise.all([
    rows(`SELECT l.id, l.reference_no AS ref, l.subject AS title, l.status FROM letters l WHERE ${letterVisibleSql(req, 'l')} AND (l.subject ILIKE $1 OR l.reference_no ILIKE $1) ORDER BY l.id DESC LIMIT 6`, [like]),
    rows(`SELECT t.id, t.task_ref AS ref, t.title, t.status FROM tasks t WHERE ${taskVisibleSql(req, 't')} AND (t.title ILIKE $1 OR t.task_ref ILIKE $1) ORDER BY t.id DESC LIMIT 6`, [like]),
    rows(`SELECT m.id, m.meeting_ref AS ref, m.title, m.status FROM meetings m WHERE ${meetingVisibleSql(req, 'm')} AND (m.title ILIKE $1 OR m.meeting_ref ILIKE $1) ORDER BY m.starts_at DESC LIMIT 6`, [like]),
    rows(`SELECT d.id, d.decision_ref AS ref, d.title, d.status FROM decisions d WHERE ${decisionVisibleSql(req, 'd')} AND (d.title ILIKE $1 OR d.decision_ref ILIKE $1) ORDER BY d.id DESC LIMIT 6`, [like]),
    rows(`SELECT d.id, d.title AS title, d.category AS ref, d.access_scope AS status FROM documents d WHERE NOT d.is_archived AND d.title ILIKE $1 AND d.linked_type IS NULL
        AND (d.owner_id=${U} OR d.access_scope='general' OR (d.access_scope='restricted' AND d.department_id = ANY(ARRAY[${units.join(',')}]::int[])) OR ${can(req.auth, 'letter.confidential') ? 'TRUE' : 'FALSE'}) ORDER BY d.id DESC LIMIT 6`, [like]),
  ]);
  res.json({ letters, tasks, meetings, decisions, documents });
}));
module.exports = router;
