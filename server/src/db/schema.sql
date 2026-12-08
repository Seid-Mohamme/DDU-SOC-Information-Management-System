-- SoC-MIS relational schema (PostgreSQL 13+)
-- Design principles (System Design s6): integer PKs, FKs everywhere, status-history tables,
-- UTC timestamps, soft archival, append-only audit + letter movements.

CREATE TABLE institutions (
  id serial PRIMARY KEY, name text NOT NULL, code text NOT NULL UNIQUE
);
CREATE TABLE institutes (
  id serial PRIMARY KEY, institution_id int NOT NULL REFERENCES institutions(id),
  name text NOT NULL, code text NOT NULL UNIQUE
);
CREATE TABLE schools (
  id serial PRIMARY KEY, institute_id int NOT NULL REFERENCES institutes(id),
  name text NOT NULL, code text NOT NULL UNIQUE
);
-- "departments" also holds school offices (Dean's office, Registrar, PG, RTT) via unit_type
CREATE TABLE departments (
  id serial PRIMARY KEY, school_id int NOT NULL REFERENCES schools(id),
  name text NOT NULL, code text NOT NULL UNIQUE,
  unit_type text NOT NULL DEFAULT 'department' CHECK (unit_type IN ('department','office')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id serial PRIMARY KEY,
  username text NOT NULL, email text,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  token_version int NOT NULL DEFAULT 0,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_lower ON users (lower(username));
CREATE UNIQUE INDEX users_email_lower ON users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE employees (
  id serial PRIMARY KEY,
  user_id int UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  employee_no text NOT NULL UNIQUE,
  full_name text NOT NULL,
  rank text,
  employment_status text NOT NULL DEFAULT 'Active',
  department_id int REFERENCES departments(id),
  phone text,
  is_instructor boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX employees_dept ON employees(department_id);

CREATE TABLE roles (
  id serial PRIMARY KEY, key text NOT NULL UNIQUE, name text NOT NULL,
  scope_type text NOT NULL DEFAULT 'school' CHECK (scope_type IN ('school','department','office','assignment')),
  description text, is_system boolean NOT NULL DEFAULT false
);
CREATE TABLE permissions (
  id serial PRIMARY KEY, key text NOT NULL UNIQUE, description text, category text
);
CREATE TABLE role_permissions (
  role_id int NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id int NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
-- department_id NULL = school-wide; otherwise scoped to that unit
CREATE TABLE user_roles (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id int NOT NULL REFERENCES roles(id),
  department_id int REFERENCES departments(id),
  valid_from date NOT NULL DEFAULT current_date,
  valid_to date,
  created_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_roles_user ON user_roles(user_id);

CREATE TABLE committees (
  id serial PRIMARY KEY, name text NOT NULL, department_id int REFERENCES departments(id),
  committee_type text NOT NULL DEFAULT 'standing', active_from date, active_to date
);
CREATE TABLE committee_members (
  id serial PRIMARY KEY, committee_id int NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id), member_role text NOT NULL DEFAULT 'Member',
  active_from date, active_to date
);

-- ---------------------------------------------------------------- academic
CREATE TABLE academic_years (
  id serial PRIMARY KEY, label text NOT NULL UNIQUE, start_date date NOT NULL, end_date date NOT NULL,
  is_active boolean NOT NULL DEFAULT false, CHECK (end_date > start_date)
);
CREATE TABLE academic_periods (
  id serial PRIMARY KEY, academic_year_id int NOT NULL REFERENCES academic_years(id),
  name text NOT NULL, start_date date NOT NULL, end_date date NOT NULL,
  is_active boolean NOT NULL DEFAULT false, CHECK (end_date > start_date)
);
CREATE TABLE program_types (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL
);
CREATE TABLE academic_programs (
  id serial PRIMARY KEY, department_id int NOT NULL REFERENCES departments(id),
  name text NOT NULL, level text NOT NULL DEFAULT 'Undergraduate'
);
CREATE TABLE courses (
  id serial PRIMARY KEY, department_id int NOT NULL REFERENCES departments(id),
  code text NOT NULL UNIQUE, title text NOT NULL,
  credit_value numeric(4,1) NOT NULL DEFAULT 3,
  lecture_hours numeric(4,1) NOT NULL DEFAULT 3,
  lab_hours numeric(4,1) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE curricula (
  id serial PRIMARY KEY, program_id int NOT NULL REFERENCES academic_programs(id),
  version text NOT NULL, effective_from date, status text NOT NULL DEFAULT 'Approved'
);
CREATE TABLE curriculum_courses (
  id serial PRIMARY KEY, curriculum_id int NOT NULL REFERENCES curricula(id) ON DELETE CASCADE,
  course_id int NOT NULL REFERENCES courses(id), semester_no int, is_required boolean NOT NULL DEFAULT true,
  UNIQUE (curriculum_id, course_id)
);
CREATE TABLE course_prerequisites (
  course_id int NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  prerequisite_course_id int NOT NULL REFERENCES courses(id),
  PRIMARY KEY (course_id, prerequisite_course_id), CHECK (course_id <> prerequisite_course_id)
);

-- one offering row per (course, period, program type, department); shared delivery linked by delivery_group
CREATE TABLE course_offerings (
  id serial PRIMARY KEY, offering_ref text UNIQUE,
  course_id int NOT NULL REFERENCES courses(id),
  academic_period_id int NOT NULL REFERENCES academic_periods(id),
  program_type_id int NOT NULL REFERENCES program_types(id),
  department_id int NOT NULL REFERENCES departments(id),
  status text NOT NULL DEFAULT 'Draft'
    CHECK (status IN ('Draft','Submitted','Recommended','Returned','Approved')),
  version int NOT NULL DEFAULT 1,
  enrollment_estimate int,
  delivery_group text,
  is_exception boolean NOT NULL DEFAULT false,
  exception_reason text,
  notes text,
  created_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, academic_period_id, program_type_id, department_id)
);
CREATE INDEX offerings_status ON course_offerings(status, department_id, academic_period_id);
CREATE TABLE offering_sections (
  id serial PRIMARY KEY, offering_id int NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
  section_code text NOT NULL, student_group text, capacity int,
  UNIQUE (offering_id, section_code)
);
CREATE TABLE offering_instructors (
  id serial PRIMARY KEY, section_id int NOT NULL REFERENCES offering_sections(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id),
  role text NOT NULL DEFAULT 'Lecturer',
  allocation_share numeric(4,3) NOT NULL DEFAULT 1 CHECK (allocation_share > 0 AND allocation_share <= 1),
  UNIQUE (section_id, employee_id)
);

-- generic workflow history (course offerings, timetables, workload submissions, decisions ...)
CREATE TABLE status_history (
  id serial PRIMARY KEY, entity_type text NOT NULL, entity_id int NOT NULL,
  from_status text, to_status text NOT NULL, actor_id int REFERENCES users(id),
  acting_delegation_id int, note text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_history_entity ON status_history(entity_type, entity_id);

CREATE TABLE classrooms (
  id serial PRIMARY KEY, building text, room_code text NOT NULL UNIQUE, capacity int NOT NULL DEFAULT 40,
  room_type text NOT NULL DEFAULT 'Classroom' CHECK (room_type IN ('Classroom','Laboratory','Hall')),
  equipment text, is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE timetables (
  id serial PRIMARY KEY, name text NOT NULL,
  academic_period_id int NOT NULL REFERENCES academic_periods(id),
  program_type_id int NOT NULL REFERENCES program_types(id),
  version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'Draft'
    CHECK (status IN ('Draft','Under Review','Approved','Published','Superseded')),
  exception_note text, created_by int REFERENCES users(id),
  published_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE schedule_sessions (
  id serial PRIMARY KEY, timetable_id int NOT NULL REFERENCES timetables(id) ON DELETE CASCADE,
  section_id int NOT NULL REFERENCES offering_sections(id),
  day_of_week smallint NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_time time NOT NULL, end_time time NOT NULL,
  room_id int REFERENCES classrooms(id),
  employee_id int REFERENCES employees(id),
  session_type text NOT NULL DEFAULT 'lecture' CHECK (session_type IN ('lecture','lab')),
  student_group text,
  CHECK (end_time > start_time)
);
CREATE INDEX sessions_tt ON schedule_sessions(timetable_id);
CREATE INDEX sessions_slot ON schedule_sessions(day_of_week, start_time, end_time);

-- ---------------------------------------------------------------- workload
CREATE TABLE workload_rules (
  id serial PRIMARY KEY, name text NOT NULL,
  program_type_id int REFERENCES program_types(id),     -- NULL = applies to all program types
  lecture_factor numeric(5,2) NOT NULL DEFAULT 1,
  lab_factor numeric(5,2) NOT NULL DEFAULT 1,
  repeat_lecture_factor numeric(5,2) NOT NULL DEFAULT 1, -- factor for 2nd+ sections of same course (double-count guard)
  min_hours numeric(5,1), max_hours numeric(5,1),
  version int NOT NULL DEFAULT 1, effective_from date NOT NULL DEFAULT current_date,
  is_active boolean NOT NULL DEFAULT true, notes text
);
CREATE TABLE workload_records (
  id serial PRIMARY KEY, employee_id int NOT NULL REFERENCES employees(id),
  academic_period_id int NOT NULL REFERENCES academic_periods(id),
  status text NOT NULL DEFAULT 'Submitted', rule_version text, total_hours numeric(7,2) NOT NULL DEFAULT 0,
  snapshot_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, academic_period_id)
);
CREATE TABLE workload_items (
  id serial PRIMARY KEY, record_id int NOT NULL REFERENCES workload_records(id) ON DELETE CASCADE,
  offering_instructor_id int REFERENCES offering_instructors(id) ON DELETE SET NULL,
  program_type_id int REFERENCES program_types(id), course_code text, section_code text,
  component text NOT NULL, hours numeric(6,2) NOT NULL
);
CREATE TABLE workload_adjustments (
  id serial PRIMARY KEY, employee_id int NOT NULL REFERENCES employees(id),
  academic_period_id int NOT NULL REFERENCES academic_periods(id),
  hours numeric(5,1) NOT NULL, reason text NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected')),
  requested_by int REFERENCES users(id), approved_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workload_submissions (
  id serial PRIMARY KEY, department_id int NOT NULL REFERENCES departments(id),
  academic_period_id int NOT NULL REFERENCES academic_periods(id),
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Accepted','Returned')),
  submitted_by int REFERENCES users(id), submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by int REFERENCES users(id), reviewed_at timestamptz, review_comment text,
  UNIQUE (department_id, academic_period_id)
);

-- ---------------------------------------------------------------- examinations
CREATE TABLE examinations (
  id serial PRIMARY KEY, academic_period_id int NOT NULL REFERENCES academic_periods(id),
  name text NOT NULL, exam_type text NOT NULL DEFAULT 'Final',
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Published')),
  created_by int REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE exam_sessions (
  id serial PRIMARY KEY, examination_id int NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  course_id int NOT NULL REFERENCES courses(id),
  department_id int NOT NULL REFERENCES departments(id),
  exam_date date NOT NULL, start_time time NOT NULL, end_time time NOT NULL,
  room_id int REFERENCES classrooms(id),
  required_invigilators int NOT NULL DEFAULT 2 CHECK (required_invigilators >= 0),
  notes text, CHECK (end_time > start_time)
);
CREATE INDEX exam_sessions_date ON exam_sessions(exam_date);
CREATE TABLE invigilator_assignments (
  id serial PRIMARY KEY, exam_session_id int NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  employee_id int NOT NULL REFERENCES employees(id), assigned_by int REFERENCES users(id),
  status text NOT NULL DEFAULT 'Assigned'
    CHECK (status IN ('Assigned','Confirmed','Attended','Absent','Replaced','Cancelled')),
  override_reason text, replaced_by_assignment_id int REFERENCES invigilator_assignments(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX invig_unique_active ON invigilator_assignments(exam_session_id, employee_id)
  WHERE status NOT IN ('Replaced','Cancelled');
CREATE TABLE invigilation_attendance (
  id serial PRIMARY KEY, assignment_id int NOT NULL REFERENCES invigilator_assignments(id) ON DELETE CASCADE,
  attendance_status text NOT NULL, recorded_by int REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- documents & templates
CREATE TABLE documents (
  id serial PRIMARY KEY, title text NOT NULL, category text NOT NULL DEFAULT 'General',
  access_scope text NOT NULL DEFAULT 'general' CHECK (access_scope IN ('general','restricted','confidential')),
  department_id int REFERENCES departments(id), owner_id int REFERENCES users(id),
  linked_type text, linked_id int, current_version int NOT NULL DEFAULT 1,
  is_archived boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_link ON documents(linked_type, linked_id);
CREATE TABLE document_versions (
  id serial PRIMARY KEY, document_id int NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version int NOT NULL, original_name text NOT NULL, mime_type text NOT NULL,
  size_bytes int NOT NULL, checksum text NOT NULL, content bytea NOT NULL,
  scan_status text NOT NULL DEFAULT 'not_scanned', note text,
  uploaded_by int REFERENCES users(id), uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version)
);
CREATE TABLE document_templates (
  id serial PRIMARY KEY, template_code text NOT NULL,
  level text NOT NULL CHECK (level IN ('University','Institute','School')),
  name text NOT NULL, version int NOT NULL DEFAULT 1,
  approval_status text NOT NULL DEFAULT 'Draft' CHECK (approval_status IN ('Draft','Approved','Retired')),
  letterhead_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  body_template text NOT NULL,
  approved_by int REFERENCES users(id), approved_at timestamptz,
  created_by int REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_code, version)
);

-- ---------------------------------------------------------------- letters / OBT
CREATE TABLE reference_counters (
  scope text NOT NULL, year int NOT NULL, seq int NOT NULL DEFAULT 0, PRIMARY KEY (scope, year)
);
CREATE TABLE letters (
  id serial PRIMARY KEY, reference_no text UNIQUE,
  letter_type text NOT NULL DEFAULT 'Letter',
  direction text NOT NULL DEFAULT 'outgoing' CHECK (direction IN ('incoming','outgoing','internal')),
  subject text NOT NULL, body text,
  category text NOT NULL DEFAULT 'General', priority text NOT NULL DEFAULT 'Normal'
    CHECK (priority IN ('Low','Normal','High','Urgent')),
  confidentiality text NOT NULL DEFAULT 'general' CHECK (confidentiality IN ('general','restricted','confidential')),
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Registered','Sent','Completed','Archived')),
  sender_user_id int NOT NULL REFERENCES users(id),
  sender_unit_id int REFERENCES departments(id),
  on_behalf_of int REFERENCES users(id),
  external_party text,
  issue_date date, received_date date,
  parent_letter_id int REFERENCES letters(id),
  template_id int REFERENCES document_templates(id),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX letters_status ON letters(status, created_at DESC);
CREATE TABLE letter_recipients (
  id serial PRIMARY KEY, letter_id int NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
  recipient_unit_id int REFERENCES departments(id),
  recipient_user_id int REFERENCES users(id),
  response_required boolean NOT NULL DEFAULT false,
  due_at timestamptz,
  recipient_status text NOT NULL DEFAULT 'Draft' CHECK (recipient_status IN
    ('Draft','Sent','Delivered','Received','Acknowledged','Assigned','In Progress',
     'Response Submitted','Returned','Approved','Completed','Archived')),
  current_holder_user_id int REFERENCES users(id),
  current_holder_unit_id int REFERENCES departments(id),
  forwarded_from_id int REFERENCES letter_recipients(id),
  next_action text,
  delivered_at timestamptz, received_at timestamptz, acknowledged_at timestamptz,
  response_submitted_at timestamptz, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (recipient_unit_id IS NOT NULL OR recipient_user_id IS NOT NULL)
);
CREATE INDEX lr_letter ON letter_recipients(letter_id);
CREATE INDEX lr_due ON letter_recipients(due_at) WHERE response_required;
CREATE INDEX lr_unit ON letter_recipients(recipient_unit_id);
CREATE INDEX lr_user ON letter_recipients(recipient_user_id);
CREATE TABLE letter_movements (
  id serial PRIMARY KEY, letter_id int NOT NULL REFERENCES letters(id),
  recipient_id int REFERENCES letter_recipients(id),
  from_user_id int REFERENCES users(id), to_user_id int REFERENCES users(id),
  from_unit_id int REFERENCES departments(id), to_unit_id int REFERENCES departments(id),
  action text NOT NULL, note text, acting_delegation_id int,
  action_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lm_letter ON letter_movements(letter_id, action_at);
CREATE TABLE letter_acknowledgments (
  id serial PRIMARY KEY, recipient_id int NOT NULL REFERENCES letter_recipients(id),
  acknowledged_by int NOT NULL REFERENCES users(id), acknowledged_at timestamptz NOT NULL DEFAULT now(), note text
);
CREATE TABLE letter_responses (
  id serial PRIMARY KEY, original_letter_id int NOT NULL REFERENCES letters(id),
  recipient_id int NOT NULL REFERENCES letter_recipients(id),
  response_ref text, iteration int NOT NULL DEFAULT 1, body text NOT NULL,
  submitted_by int NOT NULL REFERENCES users(id), submitted_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Approved','Returned')),
  reviewed_by int REFERENCES users(id), reviewed_at timestamptz, review_comment text
);
CREATE TABLE letter_attachments (
  id serial PRIMARY KEY, letter_id int NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
  document_id int NOT NULL REFERENCES documents(id), attachment_type text NOT NULL DEFAULT 'attachment'
);

-- ---------------------------------------------------------------- tasks
CREATE TABLE tasks (
  id serial PRIMARY KEY, task_ref text NOT NULL UNIQUE, title text NOT NULL,
  description text, expected_output text,
  priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
  start_date date, due_at timestamptz,
  status text NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending','In Progress','Submitted','Returned','Completed','Rejected','Cancelled')),
  source_type text, source_id int, source_recipient_id int REFERENCES letter_recipients(id),
  created_by int NOT NULL REFERENCES users(id),
  accountable_user_id int REFERENCES users(id),
  on_behalf_of int REFERENCES users(id),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_status_due ON tasks(status, due_at);
CREATE INDEX tasks_source ON tasks(source_type, source_id);
CREATE TABLE task_assignments (
  id serial PRIMARY KEY, task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  unit_id int REFERENCES departments(id), user_id int REFERENCES users(id),
  assigned_by int REFERENCES users(id), status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Reassigned')),
  delegated_from int REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  CHECK (unit_id IS NOT NULL OR user_id IS NOT NULL)
);
CREATE INDEX ta_user ON task_assignments(user_id);
CREATE INDEX ta_unit ON task_assignments(unit_id);
CREATE TABLE task_updates (
  id serial PRIMARY KEY, task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id), progress int CHECK (progress BETWEEN 0 AND 100),
  comment text, document_id int REFERENCES documents(id), is_submission boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE task_reviews (
  id serial PRIMARY KEY, task_id int NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  reviewer_id int NOT NULL REFERENCES users(id),
  decision text NOT NULL CHECK (decision IN ('accepted','rejected','returned','completed')),
  comments text, reviewed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- meetings & decisions
CREATE TABLE meetings (
  id serial PRIMARY KEY, meeting_ref text NOT NULL UNIQUE, title text NOT NULL,
  meeting_type text NOT NULL DEFAULT 'School' CHECK (meeting_type IN ('School','Department','Committee','Coordination')),
  organizer_id int NOT NULL REFERENCES users(id),
  committee_id int REFERENCES committees(id), department_id int REFERENCES departments(id),
  starts_at timestamptz NOT NULL, ends_at timestamptz, venue text, online_link text,
  status text NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled','Held','Cancelled')),
  agenda_status text NOT NULL DEFAULT 'Draft' CHECK (agenda_status IN ('Draft','Published')),
  agenda_version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE meeting_participants (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id), is_required boolean NOT NULL DEFAULT true,
  response_status text NOT NULL DEFAULT 'Pending',
  attendance_status text NOT NULL DEFAULT 'Invited' CHECK (attendance_status IN ('Invited','Present','Absent','Apology')),
  UNIQUE (meeting_id, user_id)
);
CREATE TABLE agenda_items (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  item_no int NOT NULL, title text NOT NULL, presenter text, duration_min int,
  document_id int REFERENCES documents(id)
);
CREATE TABLE meeting_minutes (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  version int NOT NULL, content text NOT NULL,
  status text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Reviewed','Approved','Superseded')),
  correction_note text, written_by int REFERENCES users(id), approved_by int REFERENCES users(id),
  approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, version)
);
CREATE TABLE meeting_resolutions (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  resolution_no int NOT NULL, text text NOT NULL, UNIQUE (meeting_id, resolution_no)
);
CREATE TABLE decisions (
  id serial PRIMARY KEY, decision_ref text NOT NULL UNIQUE,
  source_meeting_id int REFERENCES meetings(id), resolution_id int REFERENCES meeting_resolutions(id),
  title text NOT NULL, description text,
  responsible_unit_id int REFERENCES departments(id), accountable_user_id int REFERENCES users(id),
  due_at timestamptz,
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active','In Progress','Implemented','Returned','Closed','Informational')),
  is_informational boolean NOT NULL DEFAULT false,
  progress int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  closed_by int REFERENCES users(id), closed_at timestamptz, closing_comment text,
  created_by int REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE decision_owners (
  id serial PRIMARY KEY, decision_id int NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
  unit_id int REFERENCES departments(id), user_id int REFERENCES users(id), responsibility text
);
CREATE TABLE decision_updates (
  id serial PRIMARY KEY, decision_id int NOT NULL REFERENCES decisions(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id), progress int, comment text,
  evidence_document_id int REFERENCES documents(id), created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- delegation
CREATE TABLE delegations (
  id serial PRIMARY KEY, delegator_id int NOT NULL REFERENCES users(id),
  delegate_id int NOT NULL REFERENCES users(id),
  scope_json jsonb NOT NULL,                       -- {"permissions":[...], "department_id": null|n}
  reason text, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Active','Declined','Revoked','Expired')),
  accepted_at timestamptz, revoked_at timestamptz, revoked_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at), CHECK (delegator_id <> delegate_id)
);

-- ---------------------------------------------------------------- notifications / reminders / settings / audit
CREATE TABLE notifications (
  id serial PRIMARY KEY, user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type text NOT NULL, title text NOT NULL, message text, link text,
  source_type text, source_id int, is_mandatory boolean NOT NULL DEFAULT false,
  dedupe_key text, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, read_at, created_at DESC);
CREATE UNIQUE INDEX notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE reminder_jobs (
  id serial PRIMARY KEY, source_type text NOT NULL, source_id int NOT NULL, rule_key text NOT NULL,
  recipient_user_id int REFERENCES users(id), scheduled_at timestamptz, sent_at timestamptz,
  status text NOT NULL DEFAULT 'sent', attempts int NOT NULL DEFAULT 1,
  idempotency_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_preferences (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE, event_type text NOT NULL,
  in_app boolean NOT NULL DEFAULT true, email boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, event_type)
);
CREATE TABLE system_settings (
  key text PRIMARY KEY, value jsonb NOT NULL, description text,
  updated_by int REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY, actor_id int, acting_delegation_id int,
  action text NOT NULL, entity_type text, entity_id text,
  before_json jsonb, after_json jsonb, ip text, occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_time ON audit_logs(occurred_at DESC);

-- AUD-02 / BR-04: append-only protection enforced by the database itself
CREATE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not permitted', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER letter_movements_append_only BEFORE UPDATE OR DELETE ON letter_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
