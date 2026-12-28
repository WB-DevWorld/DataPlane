#!/bin/sh
# Runs once, when the database is made. The application's login is no superuser, so the rules on rows hold for it as well.
set -e
psql -v ON_ERROR_STOP=1 -U postgres -v pass="$APP_PASSWORD" <<'SQL'
create role data login createrole password :'pass';
create database data owner data;
SQL
psql -v ON_ERROR_STOP=1 -U postgres -d data -c 'create extension if not exists pg_trgm'
