BEGIN;
CREATE TABLE IF NOT EXISTS public.user_login_log (
  log_id text PRIMARY KEY,
  occurred_at timestamptz NOT NULL,
  local_day date NOT NULL,
  staff_id text NOT NULL DEFAULT '',
  staff_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  department text NOT NULL DEFAULT '',
  event text NOT NULL CHECK (event IN ('Login','Access','Logout','Failed Login')),
  result text NOT NULL CHECK (result IN ('Success','Failed')),
  device_id text NOT NULL,
  device_type text NOT NULL,
  os text NOT NULL,
  browser text NOT NULL,
  ip_address inet,
  remark text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS user_login_log_day_time_idx ON public.user_login_log(local_day,occurred_at DESC);
CREATE INDEX IF NOT EXISTS user_login_log_staff_day_idx ON public.user_login_log(staff_id,local_day);
CREATE UNIQUE INDEX IF NOT EXISTS user_login_log_daily_access_idx ON public.user_login_log(staff_id,device_id,local_day) WHERE event='Access';
REVOKE ALL ON public.user_login_log FROM PUBLIC, tbh_login_app;
GRANT CONNECT ON DATABASE tbh_hr TO tbh_login_app;
GRANT USAGE ON SCHEMA public TO tbh_login_app;
GRANT SELECT, INSERT ON public.user_login_log TO tbh_login_app;
CREATE OR REPLACE FUNCTION public.prune_login_audit() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  DELETE FROM public.user_login_log WHERE occurred_at < now() - interval '180 days';
$$;
REVOKE ALL ON FUNCTION public.prune_login_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prune_login_audit() TO tbh_login_app;
COMMIT;
