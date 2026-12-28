-- Another system may say "there is something new" (POST /hooks/<source>). What it sends is only checked, never stored.
alter table intake.sources
  add column hook bytea,              -- the secret of these calls, encrypted; null: switched off
  add column hook_at timestamptz;     -- the last call that led to a fetch, so that there is at most one a minute
