#!/bin/bash
# Puts everything back on a new server, from a locked copy kept elsewhere. docs/HOSTING.md, "The whole server is gone".
#   bash bring-back.sh <name> <newest|time> <compose.yml> <project>
# such as: bash bring-back.sh production/data-platform newest compose.yml <the project name Dokploy shows>
# In this folder: bucket.env (COPIES_ENDPOINT, _BUCKET, _REGION, _KEY_ID, _KEY, with a key that may READ) and key.txt (the
# private key). It stops at the first fault and never writes into a database that holds something.
set -euo pipefail
name=$1 wanted=$2 file=$3 project=$4
stop() { echo "STOP: $*" >&2; exit 1; }
for f in bucket.env key.txt "$file"; do [ -f "$f" ] || stop "there is no $f here"; done
[ ! -e copy ] || stop "there is a folder \"copy\" here already. Look what it is, and move it away"
image=$(sed -n '/^  elsewhere:/,/^  [a-z]/s/^    image: //p' "$file")
[ -n "$image" ] || stop "$file has no service \"elsewhere\", which names the image that opens copies"
umask 077; mkdir copy
me=$(id -u):$(id -g)
# As whoever runs this, so that nobody else can read the opened files.
docker run --rm --user "$me" --network host --env-file bucket.env -v "$PWD/key.txt:/key.txt:ro" -v "$PWD/copy:/copy" "$image" node fetch.mjs fetch "$name" "$wanted" /copy
# The bucket's own settings are not among them: a practice must never write among the real copies.
mv copy/settings.env settings.env
compose() { docker compose -p "$project" -f "$file" --env-file settings.env "$@"; }
! grep -q '^  dokploy-network:' "$file" || docker network inspect dokploy-network > /dev/null 2>&1 || docker network create dokploy-network > /dev/null
compose up -d --wait db
sql() { compose exec -T db psql -X -q -U postgres -v ON_ERROR_STOP=1 "$@"; }
[ "$(sql -d data -Atc "select count(*) from pg_class where relkind = 'r' and relnamespace::regnamespace::text !~ '^(pg_|information_schema)'")" = 0 ] || stop "the database of $project holds something already"
# Two of these roles are there already, and that is no fault. They keep the passwords of settings.env.
compose exec -T db psql -X -q -U postgres < copy/roles.sql > /dev/null 2>&1
sql -c "drop database data" -c "create database data owner data"
compose exec -T db pg_restore -U postgres -d data --exit-on-error < copy/data.dump
docker run --rm --user "$me" --network "container:$(compose ps -q db)" -e PGHOST=127.0.0.1 -e PGUSER=postgres -e "PGPASSWORD=$(compose exec -T db printenv POSTGRES_PASSWORD)" -v "$PWD/copy:/copy:ro" "$image" node check.mjs /copy
compose up -d --wait
echo "Everything runs again. Now look at the figures, and then remove key.txt, bucket.env, settings.env and the folder copy."
