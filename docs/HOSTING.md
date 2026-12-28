# Putting it on a server

`compose.yaml` runs everything on one server: the dashboard (`web`), the server behind it (`api`), PostgreSQL (`db`)
and nightly copies (`backup`). Only `web` is reached from outside. It takes about 1 GB of memory in ordinary use and is
limited to about 3.2 GB; the images take about 800 MB of disk.

Staging and production are two separate installations with their own settings, database and sign-in registration.
Write real server addresses in neither this repository nor its pull requests.

## Before the first start

1. **Address.** A DNS record for the name people will open, leading to the server.
2. **Sign-in.** One AccessLobby registration for each address. Some choices can't be changed once it is active, so let the
   owner see them first:

   | Setting | Value |
   | --- | --- |
   | Return address | `ORIGIN` + `/auth/callback` |
   | Address after signing out | `ORIGIN` + `/` |
   | Who may enter | only people who were approved |
   | Shown in the list of applications | no |

3. **Settings.** Every line of `.env.example`, with values made for this installation. Keep `SECRETS_KEY` in the password
   store as well: a backup without it brings back everything except the keys of the data sources.

## Start

```sh
docker compose up -d --build     # or without --build, when API_IMAGE and WEB_IMAGE name finished images
docker compose ps                # all four run and say "healthy"
```

The server's own proxy ends TLS and hands the address on to `WEB_LISTEN`. If the proxy is a container itself (Traefik in
Dokploy, for example), connect it to `web` on port 3000 instead, and leave `WEB_LISTEN` as it is.

If the server says that no network ranges are free, give both networks a fixed range in a second compose file.

Building needs about 2 GB of free memory. On a server that others share, build the images elsewhere.

Then check, in this order:

- `ORIGIN/healthz` says `"ok": true`.
- A private browser window shows the sign-in page and no figures.
- The person in `FIRST_ADMIN_ID` signs in and sees "People and rights". Somebody without a role signs in and sees nothing.
- `docker compose logs backup` says "backup made".

After that fill the database ([FIRST-FILLING.md](FIRST-FILLING.md)), compare the totals with the shop's own reports, and
only then invite others.

## Staging, on a server with Dokploy

The workflow "Release to staging" is started by hand with a commit of `main`. It tests, builds and publishes both images, and
writes one file, `compose.yml`, to the branch `deploy-staging` (made by `deploy/for-dokploy.mjs`). In Dokploy that is one
Compose service: this repository, that branch, `./compose.yml`, the settings of `.env.example` in its Environment tab.

- It has no public address until the workflow is run with `open`; then `HOST_NAME` (the name alone, without `https://`) is needed too.
- Its two networks have fixed ranges. Others on that server must leave them free; `INSIDE_RANGE` and `OUT_RANGE` change them.

## A new version, and going back

`docker compose run --rm backup once`, then start the new version as above. The database is brought up to date before the
server answers. Going back to the version before is starting its images again; when the newer version changed the
database, restore the copy too.

## Backups

One copy a day is kept for 14 days (`KEEP_DAYS`), and each is read back before it replaces an older one. Making one by hand
replaces today's. They lie on the same server, so a lost server loses them as well: **also bring them to another place**,
with the server's own backup service or a nightly copy of the volume `backups`. They hold the business's sales, so that
place must be private and encrypted.

### Restoring

This was tried from beginning to end on 27 December 2026. On an empty server, first start everything once, so that the
logins exist.

```sh
docker compose stop web api
docker compose run --rm --entrypoint "ls -lt /backups" backup             # choose a file
docker compose exec db psql -U postgres -c "create database restored owner data"
docker compose run --rm --entrypoint "pg_restore -h db -U postgres -d restored --exit-on-error /backups/data-0.dump" backup
docker compose exec db psql -U postgres -c "alter database data rename to data_before" -c "alter database restored rename to data"
docker compose up -d
```

`data_before` stays until somebody has looked at the result and drops it. Practise this every few months: a backup that nobody
ever restored is a hope.

## Watching

- `ORIGIN/healthz` from outside, every few minutes. It answers with a fault when the database is gone.
- The word `BACKUP FAILED` in the logs of `backup`. The container turns "unhealthy" when the newest copy is older than 25 hours.
- "Data sources" in the dashboard shows what is late or failed.
