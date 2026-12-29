-- The Data Workbench: working copies that people cut, sort and change as they like. Data comes in and never goes back,
-- and that is kept here and not only on the screens: `data_bench` writes in this schema and has no right anywhere else,
-- and the three logins that read the business data have no right in here.
create schema bench;

create table bench.lists (
  id bigint generated always as identity primary key,
  owner uuid not null,                       -- the person's number, as in app.people. A list has one person.
  name text not null check (length(name) between 1 and 120),
  columns jsonb not null default '[]',       -- in their order: id, name, number, width
  groups jsonb not null default '[]',        -- the columns whose values make the headings
  rows integer[] not null default '{}',      -- the rows in their order. A row that isn't named here was taken out.
  next_row integer not null default 1,
  next_column integer not null default 1,    -- a number is never used again, so that nothing of a column that was taken out comes back in a new one
  sources jsonb not null default '[]',       -- where the rows came from: id, kind, name, at, rows, about
  needs text[] not null default '{}',        -- the rights that its data needed when it was brought in. They only grow.
  revision integer not null default 1,       -- counts every change, so that two windows can't overwrite each other
  last_save text,                            -- the number of the newest save, so that one sent twice counts once
  created_at timestamptz not null default now(), changed_at timestamptz not null default now(), deleted_at timestamptz
);
create index on bench.lists (owner, changed_at desc);
create table bench.rows (
  list_id bigint not null references bench.lists on delete cascade, id integer not null,
  source smallint,                           -- a number from lists.sources; null: typed in by hand
  cells jsonb not null default '{}',         -- by the id of the column
  primary key (list_id, id)
);
create table bench.versions (
  id bigint generated always as identity primary key, list_id bigint not null references bench.lists on delete cascade,
  name text, kind text not null check (kind in ('first', 'named', 'auto')),
  at timestamptz not null default now(), count integer not null, revision integer not null,
  packed bytea not null                      -- the whole list, gzip
);
create index on bench.versions (list_id, id desc);
-- A file between looking at it and bringing its rows in. Gone after that, or after a day.
create table bench.files (
  id bigint generated always as identity primary key, owner uuid not null, name text not null,
  packed bytea not null, created_at timestamptz not null default now()
);

do $$ begin
  begin create role data_bench nologin; exception when duplicate_object or unique_violation then null; end;
  grant data_bench to current_user with inherit false, set true;
end $$;
grant usage on schema bench to data_bench;
grant select, insert, update, delete on all tables in schema bench to data_bench;

-- Said once for each transaction: data.person, and data.rights, the rights this person has today.
alter table bench.lists enable row level security;
alter table bench.rows enable row level security;
alter table bench.versions enable row level security;
alter table bench.files enable row level security;
create policy mine on bench.lists to data_bench
  using (owner = nullif(current_setting('data.person', true), '')::uuid and needs <@ string_to_array(current_setting('data.rights', true), ','));
create policy mine on bench.rows to data_bench using (list_id in (select id from bench.lists));
create policy mine on bench.versions to data_bench using (list_id in (select id from bench.lists));
create policy mine on bench.files to data_bench using (owner = nullif(current_setting('data.person', true), '')::uuid);
