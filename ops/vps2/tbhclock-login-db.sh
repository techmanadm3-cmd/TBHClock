#!/bin/sh
set -eu
umask 077
ROOT=/opt/tbhclock/shared
SECRET="$ROOT/secrets/login-audit.env"
NET=tbhclock_login_audit_net
VOL=tbhclock_login_audit_data
DB=tbhclock-login-audit-db
LABEL=com.techman.tbhclock.login-audit
mkdir -p "$ROOT/secrets" "$ROOT/uploads/login-audit-spool"
chmod 700 "$ROOT/uploads/login-audit-spool"
if [ ! -f "$SECRET" ]; then
  if docker container inspect "$DB" >/dev/null 2>&1 || docker volume inspect "$VOL" >/dev/null 2>&1; then
    echo LOGIN_DB_EXISTING_SECRET_MISSING >&2; exit 81
  fi
  printf 'POSTGRES_PASSWORD=%s\nTBH_LOGIN_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$SECRET"
fi
chmod 600 "$SECRET"
APP_PW=$(sed -n 's/^TBH_LOGIN_DB_PASSWORD=//p' "$SECRET")
case "$APP_PW" in ''|*[!0-9a-f]*) exit 82;; esac
[ "${#APP_PW}" -eq 64 ] || exit 82
if ! docker network inspect "$NET" >/dev/null 2>&1; then docker network create --internal --label "$LABEL=true" "$NET" >/dev/null; fi
[ "$(docker network inspect -f '{{index .Labels "com.techman.tbhclock.login-audit"}}' "$NET")" = true ] || exit 83
if ! docker volume inspect "$VOL" >/dev/null 2>&1; then docker volume create --label "$LABEL=true" "$VOL" >/dev/null; fi
[ "$(docker volume inspect -f '{{index .Labels "com.techman.tbhclock.login-audit"}}' "$VOL")" = true ] || exit 84
if ! docker container inspect "$DB" >/dev/null 2>&1; then
  docker run -d --name "$DB" --restart unless-stopped --network "$NET" --label "$LABEL=true" --env-file "$SECRET" -e POSTGRES_DB=tbh_hr -v "$VOL:/var/lib/postgresql/data" --memory=512m --cpus=1 postgres:16-alpine >/dev/null
fi
[ "$(docker inspect -f '{{index .Config.Labels "com.techman.tbhclock.login-audit"}}' "$DB")" = true ] || exit 85
if [ "$(docker inspect -f '{{.State.Running}}' "$DB")" != true ]; then docker start "$DB" >/dev/null; fi
i=0
until docker exec "$DB" pg_isready -U postgres -d tbh_hr >/dev/null 2>&1 && docker exec "$DB" psql -X -U postgres -d tbh_hr -Atqc 'SELECT 1' >/dev/null 2>&1; do
  i=$((i+1)); [ "$i" -lt 40 ] || { echo LOGIN_DB_READY=FAIL >&2; exit 86; }; sleep 2
done
# Generated hex password is never printed or committed. The application role is not an owner.
{
  printf "SELECT 'CREATE ROLE tbh_login_app LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tbh_login_app')\n\\gexec\n"
  printf "ALTER ROLE tbh_login_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '%s';
" "$APP_PW"
  cat "$(dirname "$0")/login-audit.sql"
  cat "$(dirname "$0")/activity-audit.sql"
} | docker exec -i "$DB" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d tbh_hr >/dev/null
echo LOGIN_DB_READY=PASS
