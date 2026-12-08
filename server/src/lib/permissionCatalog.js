// Granular permission catalogue + default role mapping (SRS s4, General doc s4.2).
// Roles/permissions are stored in the DB and editable by the System Administrator;
// this file only seeds the defaults.
const PERMISSIONS = {
  'users.manage': ['Create/disable accounts, assign roles', 'Administration'],
  'org.manage': ['Manage departments, offices, committees, personnel', 'Administration'],
  'roles.manage': ['Edit role-permission matrix', 'Administration'],
  'settings.manage': ['Edit system settings, workflow & reminder rules', 'Administration'],
  'audit.view': ['View audit trail', 'Administration'],

  'academic.view': ['View calendar, courses, rooms', 'Academic'],
  'academic.manage': ['Manage academic years, periods, courses, curricula, rooms', 'Academic'],

  'offering.view': ['View course offerings', 'Course offering'],
  'offering.manage': ['Prepare/submit offerings for own department', 'Course offering'],
  'offering.review': ['Committee review/recommendation of offerings', 'Course offering'],
  'offering.approve': ['School-level approval of offerings', 'Course offering'],

  'schedule.view': ['View published timetables', 'Scheduling'],
  'schedule.manage': ['Prepare timetables / sessions', 'Scheduling'],
  'schedule.approve': ['Approve & publish timetables, grant conflict exceptions', 'Scheduling'],

  'workload.view_own': ['View own workload', 'Workload'],
  'workload.manage': ['Review & submit department workload', 'Workload'],
  'workload.monitor': ['Monitor school-wide workload and review submissions', 'Workload'],
  'workload.rules': ['Maintain workload calculation rules', 'Workload'],

  'exam.view': ['View examination schedules', 'Examination'],
  'exam.manage': ['Create/import examination schedules', 'Examination'],
  'invigilation.view_own': ['View own invigilation duties', 'Examination'],
  'invigilation.assign': ['Assign invigilators (own department)', 'Examination'],
  'invigilation.monitor': ['Monitor invigilation coverage & conflicts', 'Examination'],
  'invigilation.override': ['Approve invigilation conflict exceptions', 'Examination'],

  'letter.create': ['Create & send official letters', 'Office business'],
  'letter.receive': ['Receive letters addressed to the unit/office', 'Office business'],
  'letter.respond': ['Assign, respond to and forward received letters', 'Office business'],
  'letter.review': ['Review/approve responses & close business items', 'Office business'],
  'letter.view_all': ['View all general/restricted letters school-wide', 'Office business'],
  'letter.confidential': ['Access confidential correspondence', 'Office business'],

  'task.create': ['Create tasks', 'Tasks'],
  'task.assign': ['Assign/reassign tasks', 'Tasks'],
  'task.review': ['Review submitted tasks', 'Tasks'],
  'task.view_all': ['View all tasks school-wide', 'Tasks'],

  'meeting.manage': ['Schedule meetings, agendas, minutes, resolutions', 'Meetings'],
  'decision.manage': ['Register decisions and assign owners', 'Meetings'],
  'decision.review': ['Verify & close decisions', 'Meetings'],
  'decision.view_all': ['View all decisions school-wide', 'Meetings'],

  'delegation.create': ['Delegate responsibilities', 'Delegation'],

  'document.manage': ['Upload/manage repository documents', 'Documents'],
  'document.view_all': ['View all non-confidential documents', 'Documents'],
  'template.manage': ['Create letter templates', 'Documents'],
  'template.approve': ['Approve official templates', 'Documents'],

  'report.school': ['School-wide reports & analytics', 'Reports'],
  'report.department': ['Department-scoped reports', 'Reports'],
};

// permissions that can never be delegated (DEL-03 / BR-13: no escalation, no re-delegation)
const NON_DELEGABLE = ['users.manage', 'roles.manage', 'settings.manage', 'org.manage', 'audit.view', 'delegation.create'];

const ALL = Object.keys(PERMISSIONS);
const only = (...keys) => keys;

const ROLES = [
  { key: 'SYS_ADMIN', name: 'System Administrator', scope_type: 'school',
    description: 'Technical administration; no automatic authority to approve business records.',
    perms: only('users.manage', 'org.manage', 'roles.manage', 'settings.manage', 'audit.view', 'academic.view',
      'academic.manage', 'workload.rules', 'template.manage') },
  { key: 'ASSOC_DEAN', name: 'Associate School Dean', scope_type: 'school',
    description: 'School oversight, approval, assignments, monitoring and reporting.',
    perms: ALL.filter((k) => !['users.manage', 'roles.manage', 'settings.manage', 'org.manage', 'academic.manage',
      'schedule.manage', 'offering.manage', 'offering.review', 'invigilation.assign', 'invigilation.view_own',
      'exam.manage', 'workload.rules'].includes(k)).concat(['exam.manage']) },
  { key: 'DEPT_HEAD', name: 'Department Head', scope_type: 'department',
    description: 'Department course offering, workload, invigilation, letters and tasks.',
    perms: only('academic.view', 'offering.view', 'offering.manage', 'schedule.view', 'workload.view_own', 'workload.manage',
      'exam.view', 'invigilation.assign', 'letter.create', 'letter.receive', 'letter.respond', 'letter.review',
      'task.create', 'task.assign', 'task.review', 'meeting.manage', 'decision.manage', 'decision.review',
      'delegation.create', 'document.manage', 'template.manage', 'report.department') },
  { key: 'REGISTRAR', name: 'School Registrar', scope_type: 'office',
    description: 'Class scheduling, calendar coordination, rooms and timetable records.',
    perms: only('academic.view', 'academic.manage', 'offering.view', 'schedule.view', 'schedule.manage',
      'exam.view', 'exam.manage', 'letter.create', 'letter.receive', 'letter.respond', 'task.create', 'task.assign',
      'meeting.manage', 'decision.manage', 'delegation.create', 'document.manage', 'report.department') },
  { key: 'PG_COORD', name: 'PG Coordinator', scope_type: 'office',
    description: 'Postgraduate coordination, assigned correspondence and reports.',
    perms: only('academic.view', 'offering.view', 'schedule.view', 'exam.view', 'letter.create', 'letter.receive',
      'letter.respond', 'task.create', 'task.assign', 'meeting.manage', 'decision.manage', 'delegation.create',
      'document.manage', 'report.department') },
  { key: 'RTT_COORD', name: 'RTT Coordinator', scope_type: 'office',
    description: 'Research & technology transfer coordination, correspondence and reports.',
    perms: only('academic.view', 'offering.view', 'schedule.view', 'exam.view', 'letter.create', 'letter.receive',
      'letter.respond', 'task.create', 'task.assign', 'meeting.manage', 'decision.manage', 'delegation.create',
      'document.manage', 'report.department') },
  { key: 'COURSE_COMMITTEE', name: 'Course Offering Committee', scope_type: 'assignment',
    description: 'Reviews course offering proposals and records recommendations.',
    perms: only('academic.view', 'offering.view', 'offering.review', 'schedule.view') },
  { key: 'COMMITTEE_MEMBER', name: 'Committee Member', scope_type: 'assignment',
    description: 'Participates in assigned reviews, meetings and decisions.',
    perms: only('academic.view', 'offering.view') },
  { key: 'INSTRUCTOR', name: 'Instructor', scope_type: 'assignment',
    description: 'Views own workload, timetable, invigilation duties and assigned tasks.',
    perms: only('academic.view', 'offering.view', 'schedule.view', 'workload.view_own', 'invigilation.view_own', 'exam.view') },
  { key: 'STAFF', name: 'Authorized Staff', scope_type: 'assignment',
    description: 'Performs administrative tasks assigned by an authorized office holder.',
    perms: only('academic.view') },
];

module.exports = { PERMISSIONS, NON_DELEGABLE, ROLES };
