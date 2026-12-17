# Example: Express API on Fly.io

A small test app for fitcheck. Not meant to be run. It contains:

- Express 4 with `app.listen`, deployed via `Dockerfile` + `fly.toml` (with a volume mount)
- Postgres via `pg`, Redis via `ioredis`
- `bcrypt` (native module) and JWT auth
- `multer` writing uploads to local disk, then pushing to S3
- Stripe webhook needing the raw body
- `node-cron` and `setInterval` jobs inside the process
