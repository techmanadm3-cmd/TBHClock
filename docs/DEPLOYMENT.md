# VPS2 deployment contract

This project uses a dedicated Windows self-hosted runner and a dedicated VPS2 SSH identity.

Runner-local files (never commit these):
- C:\ProgramData\TBHClock-SSH\id_ed25519
- C:\ProgramData\TBHClock-SSH\id_ed25519.pub
- C:\ProgramData\TBHClock-SSH\known_hosts
- C:\ProgramData\TBHClock-SSH\deploy.env

Expected deploy.env keys:
- TBHCLOCK_SSH_HOST=<VPS2 host>
- TBHCLOCK_SSH_PORT=<SSH port>
- TBHCLOCK_SSH_USER=<dedicated TBHClock deploy user>

The remote account should be dedicated to TBHClock and expose only a bounded deployment gateway:
- accept uploaded release archives under incoming/
- accept deploy <40-char SHA>
- unpack to a versioned release directory
- preserve server-side .env and secrets/google-service-account.json
- run Docker Compose
- perform localhost health check
- record the active SHA only after health passes
- reject arbitrary shell commands

The main-branch pipeline validates and then deploys through the verified SSH gateway. Development branch validation does not deploy.

## Google-only production SSO rollout

Production uses `/opt/tbhclock/shared/.env`; credentials must never be committed. With `AUTH_MODE=sso`, the candidate must report SSO mode and Google readiness, reject unauthenticated `/api/auth/me` with 401, and redirect `/api/auth/login/google` with 302 before ingress switches. These checks do not prove the external Google callback or a staff login succeeded; those require a real active staff login. If the candidate fails, the old ingress stays active. Do not treat public mode as a secure permanent fallback: it grants public TOP access. Restore the pre-SSO configuration only as a controlled, temporary emergency measure and redeploy using the validated pipeline.
