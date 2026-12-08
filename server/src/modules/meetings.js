const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId, isoDateTime } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, assertCan } = require('../lib/permissions');
const { meetingVisibleSql } = require('../lib/access');
const { notify } = require('../lib/notify');
const { simpleRef } = require('../lib/refno');
const { notFound, badRequest, conflict, forbidden } = require('../lib/errors');

const LIST = `SELECT m.*, COALESCE(e.full_name,u.username) AS organizer_name, d.name AS department_name,
  (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id=m.id) AS participant_count,
  (SELECT count(*)::int FROM decisions x WHERE x.source_meeting_id=m.id) AS decision_count
  FROM meetings m JOIN users u ON u.id=m.organizer_id LEFT JOIN employees e ON e.user_id=m.organizer_id LEFT JOIN departments d ON d.id=m.department_id`;
async function load(req, mid) { const m = await one(`${LIST} WHERE m.id=$1 AND ${meetingVisibleSql(req, 'm')}`, [mid]); if (!m) throw notFound(); return m; }
const isOrganizer = (req, m) => m.organizer_id === req.user.id || can(req.auth, 'decision.view_all') && can(req.auth, 'meeting.manage');

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 30); const w = [meetingVisibleSql(req, 'm')]; const prm = [];
  if (req.query.from) { prm.push(req.query.from); w.push(`m.starts_at >= $${prm.length}`); }
  if (req.query.to) { prm.push(req.query.to); w.push(`m.starts_at < ($${prm.length}::date + 1)`); }
  if (req.query.status) { prm.push(req.query.status); w.push(`m.status=$${prm.length}`); }
  if (req.query.meeting_type) { prm.push(req.query.meeting_type); w.push(`m.meeting_type=$${prm.length}`); }
  if (req.query.upcoming === '1') w.push("m.starts_at >= now() - interval '2 hours' AND m.status='Scheduled'");
  const total = (await one(`SELECT count(*)::int n FROM meetings m WHERE ${w.join(' AND ')}`, prm)).n;
  res.json({ data: await rows(`${LIST} WHERE ${w.join(' AND ')} ORDER BY m.starts_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm), meta: meta(p, total) });
}));

const mSchema = z.object({ title: z.string().min(3), meeting_type: z.enum(['School', 'Department', 'Committee', 'Coordination']).default('School'), committee_id: optId, department_id: optId,
  starts_at: isoDateTime, ends_at: isoDateTime.optional().nullable(), venue: z.string().optional().nullable(), online_link: z.string().url().optional().or(z.literal('')).nullable(),
  participants: z.array(z.object({ user_id: id, is_required: z.boolean().default(true) })).default([]) });
router.post('/', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, mSchema);
  if (d.meeting_type === 'Department') { if (!d.department_id) throw badRequest('Choose the department'); assertCan(req, 'meeting.manage', d.department_id); }
  if (d.ends_at && new Date(d.ends_at) <= new Date(d.starts_at)) throw badRequest('End must be after start');
  if (!d.venue && !d.online_link) throw badRequest('Provide a venue or an online link');
  const out = await tx(async (db) => {
    const ref = (await simpleRef(db, 'SOC-MTG'));
    const m = await db.one(`INSERT INTO meetings(meeting_ref,title,meeting_type,organizer_id,committee_id,department_id,starts_at,ends_at,venue,online_link) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [ref, d.title, d.meeting_type, req.user.id, d.committee_id || null, d.department_id || null, d.starts_at, d.ends_at || null, d.venue || null, d.online_link || null]);
    let people = d.participants;
    if (d.committee_id) { const mem = await db.rows('SELECT e.user_id AS user_id FROM committee_members cm JOIN employees e ON e.id=cm.employee_id WHERE cm.committee_id=$1 AND e.user_id IS NOT NULL', [d.committee_id]); people = [...people, ...mem.map((x) => ({ user_id: x.user_id, is_required: true }))]; }
    const uniq = new Map(people.map((x) => [x.user_id, x])); uniq.set(req.user.id, { user_id: req.user.id, is_required: true });
    for (const x of uniq.values()) await db.query('INSERT INTO meeting_participants(meeting_id,user_id,is_required) VALUES ($1,$2,$3)', [m.id, x.user_id, x.is_required]);
    await notify(db, [...uniq.keys()].filter((u) => u !== req.user.id), { type: 'meeting.scheduled', title: `Meeting invitation: ${m.title}`, message: `${new Date(m.starts_at).toISOString().slice(0, 16).replace('T', ' ')} UTC - ${m.venue || 'online'}`, link: `/meetings/${m.id}`, sourceType: 'meeting', sourceId: m.id, dedupeKey: `meeting.inv:${m.id}` });
    await audit(req, 'meeting.create', 'meeting', m.id, null, { ref, participants: uniq.size }, db);
    return m;
  });
  res.status(201).json(out);
}));

router.get('/:id', ah(async (req, res) => {
  const m = await load(req, req.params.id);
  const [participants, agenda, minutes, resolutions, decisions] = await Promise.all([
    rows(`SELECT p.*, COALESCE(e.full_name,u.username) AS full_name FROM meeting_participants p JOIN users u ON u.id=p.user_id LEFT JOIN employees e ON e.user_id=p.user_id WHERE p.meeting_id=$1 ORDER BY full_name`, [m.id]),
    rows('SELECT * FROM agenda_items WHERE meeting_id=$1 ORDER BY item_no', [m.id]),
    rows('SELECT mm.*, COALESCE(e.full_name,u.username) AS written_by_name FROM meeting_minutes mm LEFT JOIN users u ON u.id=mm.written_by LEFT JOIN employees e ON e.user_id=mm.written_by WHERE meeting_id=$1 ORDER BY version DESC', [m.id]),
    rows('SELECT * FROM meeting_resolutions WHERE meeting_id=$1 ORDER BY resolution_no', [m.id]),
    rows('SELECT id, decision_ref, title, status, due_at, resolution_id FROM decisions WHERE source_meeting_id=$1 ORDER BY id', [m.id]),
  ]);
  const mine = participants.find((p) => p.user_id === req.user.id);
  // draft agenda visible to organizer only until published
  res.json({ ...m, participants, agenda: m.agenda_status === 'Published' || isOrganizer(req, m) ? agenda : [], minutes: isOrganizer(req, m) ? minutes : minutes.filter((x) => x.status === 'Approved'),
    resolutions, decisions, can_manage: isOrganizer(req, m), my_response: mine ? mine.response_status : null });
}));
router.patch('/:id', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, mSchema.omit({ participants: true }).partial().extend({ status: z.enum(['Scheduled', 'Held', 'Cancelled']).optional() }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  if (m.status === 'Cancelled') throw conflict('Cancelled meetings cannot be changed');
  const x = { ...m, ...d };
  await tx(async (db) => {
    await db.query('UPDATE meetings SET title=$2,starts_at=$3,ends_at=$4,venue=$5,online_link=$6,status=$7 WHERE id=$1', [m.id, x.title, x.starts_at, x.ends_at || null, x.venue || null, x.online_link || null, x.status]);
    const users = (await db.rows('SELECT user_id FROM meeting_participants WHERE meeting_id=$1 AND user_id<>$2', [m.id, req.user.id])).map((r) => r.user_id);
    const changed = d.starts_at || d.venue !== undefined || d.online_link !== undefined || d.status;
    if (changed) await notify(db, users, { type: 'meeting.changed', title: `Meeting ${d.status === 'Cancelled' ? 'cancelled' : 'updated'}: ${x.title}`, link: `/meetings/${m.id}`, sourceType: 'meeting', sourceId: m.id, mandatory: d.status === 'Cancelled' });
    await audit(req, 'meeting.update', 'meeting', m.id, null, d, db);
  });
  res.json(await load(req, m.id));
}));
router.post('/:id/participants', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ user_ids: z.array(id).min(1), is_required: z.boolean().default(true) }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  await tx(async (db) => {
    for (const u of d.user_ids) await db.query('INSERT INTO meeting_participants(meeting_id,user_id,is_required) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [m.id, u, d.is_required]);
    await notify(db, d.user_ids, { type: 'meeting.scheduled', title: `Meeting invitation: ${m.title}`, link: `/meetings/${m.id}`, sourceType: 'meeting', sourceId: m.id, dedupeKey: `meeting.inv:${m.id}` });
  });
  res.json({ ok: true });
}));
router.post('/:id/rsvp', ah(async (req, res) => {
  const d = body(req, z.object({ response: z.enum(['Accepted', 'Declined', 'Tentative']) }));
  const m = await load(req, req.params.id);
  await one('UPDATE meeting_participants SET response_status=$3 WHERE meeting_id=$1 AND user_id=$2 RETURNING id', [m.id, req.user.id, d.response]);
  res.json({ ok: true });
}));
// MTG-03: agenda with versions; publication notifies invitees
router.put('/:id/agenda', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ items: z.array(z.object({ title: z.string().min(2), presenter: z.string().optional().nullable(), duration_min: z.coerce.number().int().min(1).max(600).optional().nullable() })).max(50), publish: z.boolean().default(false) }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  await tx(async (db) => {
    await db.query('DELETE FROM agenda_items WHERE meeting_id=$1', [m.id]);
    let n = 1; for (const it of d.items) await db.query('INSERT INTO agenda_items(meeting_id,item_no,title,presenter,duration_min) VALUES ($1,$2,$3,$4,$5)', [m.id, n++, it.title, it.presenter || null, it.duration_min || null]);
    if (d.publish) {
      await db.query("UPDATE meetings SET agenda_status='Published', agenda_version=agenda_version+$2 WHERE id=$1", [m.id, m.agenda_status === 'Published' ? 1 : 0]);
      const users = (await db.rows('SELECT user_id FROM meeting_participants WHERE meeting_id=$1 AND user_id<>$2', [m.id, req.user.id])).map((r) => r.user_id);
      await notify(db, users, { type: 'meeting.agenda', title: `Agenda published: ${m.title}`, link: `/meetings/${m.id}`, sourceType: 'meeting', sourceId: m.id });
    }
    await audit(req, d.publish ? 'meeting.agenda_publish' : 'meeting.agenda_save', 'meeting', m.id, null, { items: d.items.length }, db);
  });
  res.json({ ok: true });
}));
router.post('/:id/attendance', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ entries: z.array(z.object({ user_id: id, status: z.enum(['Present', 'Absent', 'Apology', 'Invited']) })).min(1) }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  await tx(async (db) => {
    for (const e of d.entries) await db.query('UPDATE meeting_participants SET attendance_status=$3 WHERE meeting_id=$1 AND user_id=$2', [m.id, e.user_id, e.status]);
    await db.query("UPDATE meetings SET status='Held' WHERE id=$1 AND status='Scheduled'", [m.id]);
    await audit(req, 'meeting.attendance', 'meeting', m.id, null, { entries: d.entries.length }, db);
  });
  res.json({ ok: true });
}));
// MTG-05/06: minutes draft -> approved; approved text is never overwritten, corrections are new versions
router.post('/:id/minutes', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ content: z.string().min(10).max(50000), correction_note: z.string().optional() }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  const out = await tx(async (db) => {
    const last = await db.one('SELECT max(version) AS v FROM meeting_minutes WHERE meeting_id=$1', [m.id]);
    const cur = last.v ? await db.one('SELECT * FROM meeting_minutes WHERE meeting_id=$1 AND version=$2', [m.id, last.v]) : null;
    if (cur && cur.status === 'Draft') { await db.query('UPDATE meeting_minutes SET content=$3, written_by=$4 WHERE meeting_id=$1 AND version=$2', [m.id, cur.version, d.content, req.user.id]); return { version: cur.version, status: 'Draft' }; }
    if (cur && cur.status === 'Approved' && !d.correction_note) throw badRequest('Approved minutes can only be corrected with a correction note (a new version is created)');
    const v = (last.v || 0) + 1;
    await db.query("INSERT INTO meeting_minutes(meeting_id,version,content,status,correction_note,written_by) VALUES ($1,$2,$3,'Draft',$4,$5)", [m.id, v, d.content, d.correction_note || null, req.user.id]);
    await audit(req, 'meeting.minutes_save', 'meeting', m.id, null, { version: v, correction: !!d.correction_note }, db);
    return { version: v, status: 'Draft' };
  });
  res.status(201).json(out);
}));
router.post('/:id/minutes/:version/approve', requirePerm('meeting.manage'), ah(async (req, res) => {
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  const mm = await one('SELECT * FROM meeting_minutes WHERE meeting_id=$1 AND version=$2', [m.id, req.params.version]); if (!mm) throw notFound();
  if (mm.status !== 'Draft') throw conflict('Only draft minutes can be approved');
  await tx(async (db) => {
    await db.query("UPDATE meeting_minutes SET status='Superseded' WHERE meeting_id=$1 AND status='Approved'", [m.id]);
    await db.query("UPDATE meeting_minutes SET status='Approved', approved_by=$3, approved_at=now() WHERE meeting_id=$1 AND version=$2", [m.id, mm.version, req.user.id]);
    const users = (await db.rows('SELECT user_id FROM meeting_participants WHERE meeting_id=$1 AND user_id<>$2', [m.id, req.user.id])).map((r) => r.user_id);
    await notify(db, users, { type: 'meeting.minutes', title: `Minutes approved: ${m.title}`, link: `/meetings/${m.id}`, sourceType: 'meeting', sourceId: m.id });
    await audit(req, 'meeting.minutes_approve', 'meeting', m.id, null, { version: mm.version }, db);
  });
  res.json({ ok: true });
}));
router.post('/:id/resolutions', requirePerm('meeting.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ text: z.string().min(5) }));
  const m = await load(req, req.params.id); if (!isOrganizer(req, m)) throw forbidden();
  const r = await one('INSERT INTO meeting_resolutions(meeting_id,resolution_no,text) VALUES ($1, COALESCE((SELECT max(resolution_no) FROM meeting_resolutions WHERE meeting_id=$1),0)+1, $2) RETURNING *', [m.id, d.text]);
  await audit(req, 'meeting.resolution', 'meeting', m.id, null, r);
  res.status(201).json(r);
}));
module.exports = router;
