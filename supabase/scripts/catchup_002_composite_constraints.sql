-- Self-heals databases whose migration 002 was applied from an OLDER variant (tables exist, but the
-- tenant-scope composite UNIQUE/FOREIGN KEY constraints are missing). `create table if not exists`
-- cannot add them later, and migration 004 needs them. Idempotent; safe on healthy databases.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      (1,  'hospital_branches', 'uq_hospital_branches_hospital_id_id', 'unique (hospital_id, id)'),
      (2,  'departments', 'fk_departments_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (3,  'departments', 'uq_departments_hospital_branch_id', 'unique (hospital_id, branch_id, id)'),
      (4,  'doctors', 'fk_doctors_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (5,  'doctors', 'fk_doctors_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (6,  'doctors', 'uq_doctors_tenant_scope_id', 'unique (hospital_id, branch_id, department_id, id)'),
      (7,  'staff', 'fk_staff_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (8,  'staff', 'fk_staff_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (9,  'patient_hospital_registrations', 'fk_patient_hosp_reg_hospital_branch', 'foreign key (hospital_id, primary_branch_id) references public.hospital_branches(hospital_id, id) on delete restrict'),
      (10, 'patient_hospital_registrations', 'uq_patient_hosp_reg_hospital_patient', 'unique (hospital_id, patient_id)'),
      (11, 'patient_hospital_registrations', 'uq_patient_hosp_reg_hospital_patient_id', 'unique (hospital_id, patient_id, id)'),
      (12, 'appointments', 'fk_appointments_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (13, 'appointments', 'fk_appointments_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (14, 'appointments', 'fk_appointments_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (15, 'appointments', 'fk_appointments_patient_hospital_registration_pair', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (16, 'appointments', 'fk_appointments_patient_registration_exact', 'foreign key (hospital_id, patient_id, patient_registration_id) references public.patient_hospital_registrations(hospital_id, patient_id, id) on delete restrict'),
      (17, 'appointments', 'uq_appointments_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id)'),
      (18, 'visits', 'fk_visits_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (19, 'visits', 'fk_visits_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (20, 'visits', 'fk_visits_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (21, 'visits', 'fk_visits_patient_hospital_registration', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (22, 'visits', 'fk_visits_appointment_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id) references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (23, 'visits', 'uq_visits_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, patient_id, id)'),
      (24, 'queue_sessions', 'fk_queue_sessions_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete cascade'),
      (25, 'queue_sessions', 'fk_queue_sessions_hospital_branch_department', 'foreign key (hospital_id, branch_id, department_id) references public.departments(hospital_id, branch_id, id) on delete restrict'),
      (26, 'queue_sessions', 'fk_queue_sessions_doctor_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id) references public.doctors(hospital_id, branch_id, department_id, id) on delete restrict'),
      (27, 'queue_sessions', 'uq_queue_sessions_full_scope_id', 'unique (hospital_id, branch_id, department_id, doctor_id, id)'),
      (28, 'queue_sessions', 'uq_queue_sessions_hospital_branch_doctor_id', 'unique (hospital_id, branch_id, doctor_id, id)'),
      (29, 'queue_entries', 'fk_queue_entries_session_full_scope', 'foreign key (hospital_id, branch_id, department_id, doctor_id, session_id) references public.queue_sessions(hospital_id, branch_id, department_id, doctor_id, id) on delete cascade'),
      (30, 'queue_entries', 'fk_queue_entries_patient_hospital_registration', 'foreign key (hospital_id, patient_id) references public.patient_hospital_registrations(hospital_id, patient_id) on delete restrict'),
      (31, 'queue_entries', 'fk_queue_entries_appointment_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id) references public.appointments(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (32, 'queue_entries', 'fk_queue_entries_visit_exact', 'foreign key (hospital_id, branch_id, department_id, doctor_id, patient_id, visit_id) references public.visits(hospital_id, branch_id, department_id, doctor_id, patient_id, id) on delete restrict'),
      (33, 'queue_entries', 'uq_queue_entries_session_scope_id', 'unique (hospital_id, branch_id, doctor_id, session_id, id)'),
      (34, 'queue_events', 'fk_queue_events_session_scope', 'foreign key (hospital_id, branch_id, doctor_id, session_id) references public.queue_sessions(hospital_id, branch_id, doctor_id, id) on delete cascade'),
      (35, 'queue_events', 'fk_queue_events_entry_scope', 'foreign key (hospital_id, branch_id, doctor_id, session_id, queue_entry_id) references public.queue_entries(hospital_id, branch_id, doctor_id, session_id, id) on delete restrict'),
      (36, 'notifications', 'fk_notifications_hospital_branch', 'foreign key (hospital_id, branch_id) references public.hospital_branches(hospital_id, id) on delete restrict')
    ) as t(ord, tbl, cname, def)
    order by ord
  loop
    if not exists (select 1 from pg_constraint where conname = r.cname and connamespace = 'public'::regnamespace) then
      begin
        execute format('alter table public.%I add constraint %I %s', r.tbl, r.cname, r.def);
      exception when duplicate_object or duplicate_table then null;
      end;
    end if;
  end loop;
end $$;
