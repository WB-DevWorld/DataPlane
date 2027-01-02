#!/bin/bash
# Tries the copies elsewhere on throwaway containers, with a real bucket (SeaweedFS): a copy is sent, the server and its
# volumes are lost, and deploy/bring-back.sh puts everything back from the bucket alone.
#   bash deploy/try-copies.sh <compose.yml made by for-dokploy.mjs, closed, for staging>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd) file=$(realpath "$1") project=copies-try name=staging/data-platform
image=$(sed -n '/^  elsewhere:/,/^  [a-z]/s/^    image: //p' "$file")
folder=$(mktemp -d); cd "$folder"; cp "$file" compose.yml
say() { echo "ok: $*"; }
stop() { echo "FAILED: $*" >&2; docker compose -p $project -f compose.yml --env-file typed.env logs --tail 30 elsewhere api >&2 || true; exit 1; }
clean() { docker rm -f copies-try-bucket > /dev/null 2>&1; docker compose -p $project -f compose.yml --env-file typed.env down -v > /dev/null 2>&1; rm -rf "$folder"; }
trap clean EXIT
# As `age-keygen` would make them. The server gets the public one only.
docker run --rm "$image" node --input-type=module -e "import { generateIdentity, identityToRecipient } from 'age-encryption'; const k = await generateIdentity(); console.log(k); console.log(await identityToRecipient(k))" > keys
head -1 keys > key.txt
cat > s3.json <<'S'
{"identities":[{"name":"server","credentials":[{"accessKey":"server","secretKey":"server-secret"}],"actions":["Write:copies"]},{"name":"owner","credentials":[{"accessKey":"owner","secretKey":"owner-secret"}],"actions":["Read:copies","List:copies","Admin"]}]}
S
chmod 755 . && chmod 644 s3.json
docker run -d --name copies-try-bucket -p 127.0.0.1:18333:8333 -v "$PWD/s3.json:/s3.json:ro" chrislusf/seaweedfs server -ip.bind=0.0.0.0 -s3 -s3.config=/s3.json -dir=/data -master.volumeSizeLimitMB=64 > /dev/null
bucket() { printf 'COPIES_ENDPOINT=%s\nCOPIES_BUCKET=copies\nCOPIES_REGION=us-east-1\nCOPIES_KEY_ID=%s\nCOPIES_KEY=%s-secret\n' "$1" "$2" "$2"; }
bucket http://127.0.0.1:18333 owner > bucket.env
random() { openssl rand -hex 32; }
odd="it's \$HOME \"and\" more"
{
  printf '%s\n' ORIGIN=https://data.example.com ACCESSLOBBY_ISSUER=https://sign-in.example.com ACCESSLOBBY_API=https://sign-in.example.com ACCESSLOBBY_CLIENT_ID=example INSIDE_RANGE=10.213.61.0/28 OUT_RANGE=10.213.62.0/28
  printf '%s\n' "DB_ADMIN_PASSWORD=$(random)" "DB_PASSWORD=$(random)" "COOKIE_SECRET=$(random)" "SECRETS_KEY=$(openssl rand -base64 32)" "OWN_NAMES=\"it's \\\$HOME \\\"and\\\" more\""
  printf '%s\n' COMPOSE_PROFILES=elsewhere "COPIES_TO=$(tail -1 keys)" COPIES_MINUTES=0.1
  bucket http://copies-try-bucket:8333 server
} > typed.env
rm keys
compose() { docker compose -p $project -f compose.yml --env-file typed.env "$@"; }
for _ in $(seq 60); do docker exec copies-try-bucket sh -c "echo 's3.bucket.create -name copies' | weed shell" > /dev/null 2>&1 && docker run --rm --network host --env-file bucket.env "$image" node fetch.mjs list x > /dev/null 2>&1 && break; sleep 1; done
COMPOSE_PROFILES= compose up -d --wait --quiet-pull 2> up.log || { tail -5 up.log; stop "it does not start"; }
docker network connect ${project}_out copies-try-bucket
sql() { compose exec -T db psql -X -U postgres -d data -Atc "$1"; }
sql "insert into bench.lists (owner, name) select gen_random_uuid(), 'Made up ' || n from generate_series(1, 50) n" > /dev/null
compose up -d elsewhere
sent() { compose logs --no-log-prefix elsewhere | grep -c '"event":"copy_sent"' || true; }
for _ in $(seq 60); do [ "$(sent)" -gt 0 ] && break; sleep 1; done
compose logs --no-log-prefix elsewhere | grep -q '"proven":true' || stop "no proven copy was sent"
say "a copy was restored once, every row counted, and sent"
before=$(sent)
sql "insert into bench.lists (owner, name) values (gen_random_uuid(), 'The newest')" > /dev/null
for _ in $(seq 60); do [ "$(sent)" -gt "$before" ] && break; sleep 1; done
[ "$(sent)" -gt "$before" ] || stop "a change was not copied"
say "a change is copied at the next look"
! docker run --rm --network host -e COPIES_ENDPOINT=http://127.0.0.1:18333 -e COPIES_BUCKET=copies -e COPIES_REGION=us-east-1 -e COPIES_KEY_ID=server -e COPIES_KEY=server-secret "$image" node fetch.mjs list $name > /dev/null 2>&1 || stop "the server's key can look into the bucket"
say "the server's own key can't look into the bucket"
rights="select string_agg(table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type, ',' order by table_schema, table_name, grantee, privilege_type) from (select distinct table_schema, table_name, grantee, privilege_type from information_schema.role_table_grants where grantee like 'data%') g"
walls="select string_agg(schemaname || tablename || policyname || roles::text || coalesce(qual, ''), ',' order by schemaname, tablename, policyname) from pg_policies"
members="select string_agg(pg_get_userbyid(roleid) || pg_get_userbyid(member) || inherit_option || set_option, ',' order by roleid::regrole::text, inherit_option, set_option) from (select distinct roleid, member, inherit_option, set_option from pg_auth_members where pg_get_userbyid(member) = 'data') m"
held="$(sql "$rights")|$(sql "$walls")|$(sql "$members")"
[ "${#held}" -gt 2000 ] || stop "the rights were not read"
docker network disconnect ${project}_out copies-try-bucket
compose down -v > /dev/null 2>&1; mv typed.env lost.env; touch typed.env
say "the server and its volumes are gone"
bash "$here/bring-back.sh" $name newest compose.yml $project
mv typed.env empty.env; cp settings.env typed.env
[ "$(sql "select count(*) || ' ' || max(name) filter (where name = 'The newest') from bench.lists")" = "51 The newest" ] || stop "the newest change is missing"
now="$(sql "$rights")|$(sql "$walls")|$(sql "$members")"
[ "$now" = "$held" ] || { diff <(tr ',' '\n' <<< "$held") <(tr ',' '\n' <<< "$now") | head -20; stop "the rights in the database are not as before"; }
[ "$(compose exec -T api printenv OWN_NAMES)" = "$odd" ] || stop "a typed setting came back differently"
[ -z "$(compose ps -q elsewhere)" ] || stop "the new server sends copies by itself"
say "everything is back: the newest row, who may read what, and the typed settings. The new server sends no copies yet"
