// Pure conflict detection used by timetables (ACA-09 / BR-08) and invigilation (EXM-04 / BR-11).
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const overlaps = (aStart, aEnd, bStart, bEnd) => toMin(aStart) < toMin(bEnd) && toMin(bStart) < toMin(aEnd);

/**
 * sessions: [{id, timetable_id, day_of_week, start_time, end_time, room_id, employee_id, student_group, ...}]
 * focusTimetableId: only pairs touching this timetable are reported.
 */
function findSessionConflicts(sessions, focusTimetableId) {
  const out = []; const seen = new Set();
  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const a = sessions[i], b = sessions[j];
      if (focusTimetableId && a.timetable_id !== focusTimetableId && b.timetable_id !== focusTimetableId) continue;
      if (a.day_of_week !== b.day_of_week || !overlaps(a.start_time, a.end_time, b.start_time, b.end_time)) continue;
      const kinds = [];
      if (a.room_id && a.room_id === b.room_id) kinds.push('room');
      if (a.employee_id && a.employee_id === b.employee_id) kinds.push('instructor');
      if (a.student_group && a.student_group === b.student_group) kinds.push('student_group');
      for (const kind of kinds) {
        const key = `${kind}:${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
        if (seen.has(key)) continue; seen.add(key);
        out.push({ kind, severity: 'error', a, b });
      }
    }
  }
  return out;
}

/** invigilation: [{assignment_id, employee_id, exam_date, start_time, end_time, session_id}] */
function findDutyOverlaps(duties) {
  const out = [];
  for (let i = 0; i < duties.length; i++) for (let j = i + 1; j < duties.length; j++) {
    const a = duties[i], b = duties[j];
    if (a.employee_id === b.employee_id && a.exam_date === b.exam_date && overlaps(a.start_time, a.end_time, b.start_time, b.end_time)) out.push({ a, b });
  }
  return out;
}
module.exports = { overlaps, toMin, findSessionConflicts, findDutyOverlaps };
