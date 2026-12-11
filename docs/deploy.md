# Deploy

The live app runs on the VPS as two containers from `docker-compose.prod.yml`: the app and its own Postgres. It is a separate compose project (`ruang-belajar-prod`) from the dev database in `docker-compose.yml`, so the two never share data.

- The app listens on `127.0.0.1:3300` only. The outside world reaches it through the Cloudflare Tunnel at `https://lms.afiefabd.com`.
- Sign-in rate limits count per visitor, by the `cf-connecting-ip` header Cloudflare sets. Never publish the app's port beyond `127.0.0.1`: anyone reaching it directly could send that header themselves and dodge the limit.
- Postgres has no port on the host. Only the app container can reach it.
- On every start, the app container applies any new migrations from `drizzle/` and then starts the server.
- Both containers restart on their own after a crash or a reboot.

## Data and backups

All accounts and class data live in the Docker volume `ruang-belajar-prod_db-data`. Rebuilds, restarts, and `docker compose down` keep it.

There are no backups. This is an accepted risk: if the disk or that volume is lost, all data is lost. Never run `docker compose down -v` or `docker volume rm` on it.

## Uploads

Files students hand in live in the Docker volume `ruang-belajar-prod_uploads`, mounted at `/app/data/uploads` (`UPLOAD_DIR`). Like the database, rebuilds and restarts keep it, and it has no backups.

Uploads are the only data that grows without limit, and the VPS disk is about 90% full. Each file is at most 10 MB, with at most 5 per submission. Check the volume's size now and then, and move uploads to object storage before the disk runs short:

```bash
docker system df -v | grep uploads
```

## First deploy

```bash
cp .env.production.example .env.production
```

Fill in `.env.production`. Git ignores it.

- `POSTGRES_PASSWORD` from `openssl rand -hex 24`. Put the same value inside `DATABASE_URL`.
- `BETTER_AUTH_SECRET` from `openssl rand -base64 32`.

Postgres saves the password the first time the volume is created. If you deploy from another checkout, copy this same file there. A newly generated one won't connect. Changing `BETTER_AUTH_SECRET` signs everyone out.

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
curl -fsS -H "cf-connecting-ip: 127.0.0.1" http://127.0.0.1:3300/api/auth/get-session   # prints null with a 200
```

## Redeploy after a merge

If the merge adds a file in `drizzle/`, the new container changes the live database on start. Save a copy first:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec db pg_dump -U ruang ruang > ~/ruang-$(date +%F).sql
```

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

## Demo class on the live site

`scripts/seed-showcase.ts` adds the demo class (teacher `bu.rina`, students `adit` to `hana`, new user `rafi`). It refuses to run twice. The prod image has no `src/`, so run it once from this checkout, after `pnpm install`, in a throwaway container on the prod network. `npx tsx` fails there, because npx can't find the `tsx` command inside a project that doesn't list it. Postgres stays without a host port, and uploads land in the prod volume.

```bash
SEED_PASSWORD='<shared password>' docker run --rm --user 1000:1000 -e HOME=/tmp \
  --network ruang-belajar-prod_default --env-file .env.production \
  -e SEED_LIVE=lms.afiefabd.com -e SEED_PASSWORD -e UPLOAD_DIR=/app/data/uploads \
  -v ruang-belajar-prod_uploads:/app/data/uploads -v "$PWD":/repo:ro -w /repo \
  node:26-slim sh -c 'npm i -s --prefix /tmp/t tsx@4 && /tmp/t/node_modules/.bin/tsx scripts/seed-showcase.ts'
```

## Logs and status

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production ps
docker compose -f docker-compose.prod.yml --env-file .env.production logs -f app
```

## Make it public through the tunnel

A person does this step, once, with Afief's go-ahead. The tunnel already carries SSH to this machine at `remote-dev.afiefabd.com`. Restarting it drops that SSH session for a few seconds, so run it from a session you can lose, and reconnect afterwards.

1. In `/etc/cloudflared/config.yml`, add the new hostname above the final catch-all rule. Keep the `remote-dev.afiefabd.com` rule and the closing `http_status:404` rule as they are:

   ```yaml
   ingress:
     - hostname: remote-dev.afiefabd.com
       service: ssh://localhost:22
     - hostname: lms.afiefabd.com
       service: http://127.0.0.1:3300
     - service: http_status:404
   ```

2. Check the file, and check that the new hostname reaches the app:

   ```bash
   cloudflared tunnel ingress validate
   cloudflared tunnel ingress rule https://lms.afiefabd.com
   ```

3. Point the DNS name at the tunnel. `cloudflared tunnel list` shows the tunnel's name.

   ```bash
   cloudflared tunnel route dns <tunnel> lms.afiefabd.com
   ```

4. Restart the tunnel:

   ```bash
   sudo systemctl restart cloudflared
   ```

5. Confirm both hostnames work. `https://lms.afiefabd.com` shows the app, and SSH to `remote-dev.afiefabd.com` connects again.

The service runs `cloudflared --config /etc/cloudflared/config.yml tunnel run`, so the file above is the one it reads.
