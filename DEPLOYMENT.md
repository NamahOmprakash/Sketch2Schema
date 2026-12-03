# Sketch2Schema Production Deployment Guide

This document describes how to run **Sketch2Schema** publicly as a secure, multi-user SaaS platform.

## 1. Architecture Overview

- **Frontend (`Dockerfile.frontend` + `nginx.conf`)**: Builds static React 19 + Vite bundle and serves it via unprivileged Nginx (`8080`), reverse-proxying `/api/` and `/health` to internal `backend:8000` so authentication cookies are same-origin.
- **Backend (`backend/`)**: FastAPI + Alembic + SQLAlchemy 2.0 + Argon2id + AES-256-GCM + Google Gemini (`gemini-3.8-flash`). Automatically runs `alembic upgrade head` on startup against the internal PostgreSQL metadata database (`sketch2schema_internal` schema).
- **Internal PostgreSQL (`postgres`)**: Stores SaaS users, rotating refresh session families, encrypted connection profiles, project states, SQL previews, execution audit records, and diagram metadata. Exposed ONLY on the Docker `internal` network in `docker-compose.prod.yml` (`ports:` intentionally omitted).
- **User External PostgreSQL Databases**: Compiled schemas are executed **only** inside isolated transactions against the signed-in user's own selected PostgreSQL connection (`sslmode=require`, `NullPool`, pinned `hostaddr` against DNS rebinding).

## 2. Required Production Secrets

Generate distinct high-entropy keys (at least 32 bytes each):

```bash
export POSTGRES_PASSWORD=$(openssl rand -base64 24)
export JWT_SECRET_KEY=$(openssl rand -base64 32)
export ENCRYPTION_MASTER_KEY=$(openssl rand -base64 32)
export N8N_S2S_HMAC_SECRET=$(openssl rand -base64 32)
export GEMINI_API_KEY="your-google-ai-studio-or-vertex-api-key"
```

Required rules enforced at startup when `APP_ENV=production`:
- `JWT_SECRET_KEY` and `ENCRYPTION_MASTER_KEY` must be at least 32 characters (fail-closed otherwise).
- `DEV_EXPOSE_RESET_TOKEN` is forced to `false`.
- `COOKIE_SECURE` defaults to `true` (`HttpOnly`, `SameSite=lax`).
- `ALLOW_PRIVATE_DB_HOSTS` should stay `false` so external user connection URLs cannot target `127.0.0.1`, RFC1918 private networks, or cloud metadata IPs (`169.254.169.254`).

## 3. Running in Production

```bash
FRONTEND_BASE_URL=https://sketch2schema.example.com \
CORS_ORIGINS=https://sketch2schema.example.com \
docker compose -f docker-compose.prod.yml up -d --build
```

Put a TLS reverse proxy (Caddy, Nginx, Traefik, Cloudflare Tunnel, or AWS ALB) in front of port `8080` so browsers connect strictly over HTTPS (`https://sketch2schema.example.com`).

## 4. Credential Encryption Key Rotation

Database connection passwords are encrypted with AES-256-GCM bound to each `user_id` as associated authenticated data (`v1:<key_id>:<nonce>:<ct>`):

1. Set `ENCRYPTION_PREVIOUS_KEYS="k1:<old-master-key>"`.
2. Set `ENCRYPTION_KEY_ID="k2"` and `ENCRYPTION_MASTER_KEY="<new-master-key>"`.
3. Restart backend: existing records using `k1` continue decrypting seamlessly while newly saved/updated credentials encrypt under `k2`. You can rotate stored rows with `app.core.crypto.rotate_encrypted_secret`.

## 5. External Database Requirements

When connecting Neon, Supabase, Amazon RDS, Cloud SQL, or self-hosted PostgreSQL:
- Use TLS (`sslmode=require`, `verify-ca`, or `verify-full`).
- Grant least privilege on the target database/schema (`CREATE` on target database/schema + table DML).
- Never connect external targets over unencrypted public networks.

## 6. Backups & Database Migrations

- Back up `sketch2schema_prod_pgdata` regularly with `pg_dump` and back up `sketch2schema_prod_uploads` (`storage/diagrams/`).
- Schema upgrades are versioned in `backend/alembic/versions/` and run automatically on container start via `alembic upgrade head`.
- Never share `GEMINI_API_KEY` on the frontend or pass user PostgreSQL credentials to AI prompts or n8n workflows.
