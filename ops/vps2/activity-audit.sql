BEGIN;
CREATE TABLE IF NOT EXISTS public.user_activity_log (
  event_id text PRIMARY KEY,
  operation_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  local_day date NOT NULL,
  staff_id text NOT NULL,
  staff_name text NOT NULL,
  email text NOT NULL,
  department text NOT NULL,
  permission text NOT NULL,
  module text NOT NULL,
  action text NOT NULL,
  record_id text NOT NULL,
  target_staff_id text NOT NULL,
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL,
  result text NOT NULL CHECK (result IN ('Intent','Success','Unconfirmed')),
  UNIQUE(operation_id,result)
);
CREATE INDEX IF NOT EXISTS user_activity_log_day_time_idx ON public.user_activity_log(local_day,occurred_at DESC);
CREATE INDEX IF NOT EXISTS user_activity_log_staff_day_idx ON public.user_activity_log(staff_id,local_day);
CREATE INDEX IF NOT EXISTS user_activity_log_module_day_idx ON public.user_activity_log(module,local_day);
REVOKE ALL ON public.user_activity_log FROM PUBLIC, tbh_login_app;
GRANT SELECT, INSERT ON public.user_activity_log TO tbh_login_app;
COMMIT;
