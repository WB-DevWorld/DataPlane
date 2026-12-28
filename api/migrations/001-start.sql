-- intake: where data comes from and how it arrived. facts: the cleaned business records. app: people and their rights.
create schema intake;
create schema facts;
create schema app;

-- People ------------------------------------------------------------------------------------------------------------
create table app.people (
  id uuid primary key,                       -- the person's number at AccessLobby, never their email
  name text not null, email text,
  role text not null,
  also text[] not null default '{}',         -- rights added to the role
  without text[] not null default '{}',      -- rights taken from it
  active boolean not null default true,
  created_at timestamptz not null default now(), seen_at timestamptz
);
create table app.actions (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  person uuid, name text, action text not null, about jsonb not null default '{}'
);
create index on app.actions (at desc);
create table app.views (
  id bigint generated always as identity primary key, person uuid not null references app.people on delete cascade,
  name text not null, address text not null, created_at timestamptz not null default now(), unique (person, name)
);

-- Intake ------------------------------------------------------------------------------------------------------------
create table intake.sources (
  id bigint generated always as identity primary key,
  kind text not null, name text not null unique,
  shop text,                                 -- the shop whose order and product numbers it brings
  settings jsonb not null default '{}',      -- never a secret
  secret bytea,                              -- encrypted; written, never shown
  active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid
);
create table intake.datasets (
  source_id bigint not null references intake.sources on delete cascade,
  name text not null, record text not null, active boolean not null default true,
  every_minutes integer check (every_minutes >= 5),   -- null: only by hand
  next_at timestamptz, cursor jsonb, last_try_at timestamptz, last_good_at timestamptz,
  data_until timestamptz,                    -- the newest moment the data speaks of
  primary key (source_id, name)
);
create table intake.runs (
  id bigint generated always as identity primary key,
  source_id bigint not null references intake.sources, dataset text not null, record text not null,
  why text not null check (why in ('hand', 'schedule', 'call', 'upload')),
  state text not null default 'waiting' check (state in ('waiting', 'running', 'done', 'partly', 'failed')),
  person uuid, attempt integer not null default 0, not_before timestamptz not null default now(),
  created_at timestamptz not null default now(), started_at timestamptz, ended_at timestamptz, beat_at timestamptz,
  received integer not null default 0, fresh integer not null default 0, changed integer not null default 0,
  same integer not null default 0, refused integer not null default 0,
  words text, settings jsonb not null default '{}'
);
create index on intake.runs (source_id, dataset, id desc);
create index on intake.runs (not_before) where state in ('waiting', 'running');
-- Never two runs of one dataset at a time.
create unique index one_run_at_a_time on intake.runs (source_id, dataset) where state = 'running';
create table intake.files (
  id bigint generated always as identity primary key, source_id bigint not null references intake.sources,
  run_id bigint references intake.runs, name text not null, print text not null, size integer not null,
  packed bytea not null,                     -- as received, gzip
  taken_at timestamptz, created_at timestamptz not null default now(), person uuid
);
create index on intake.files (run_id);
create index on intake.files (source_id, print);
create table intake.refused (
  run_id bigint not null references intake.runs on delete cascade, line integer not null, reason text not null, given jsonb,
  primary key (run_id, line)
);
-- How a record looked before it changed.
create table intake.before (
  id bigint generated always as identity primary key, run_id bigint not null references intake.runs,
  record text not null, key text not null, was jsonb not null, at timestamptz not null default now()
);
create index on intake.before (record, key);

-- Facts -------------------------------------------------------------------------------------------------------------
create table facts.shops (id text primary key, name text not null);

create table facts.products (
  id bigint generated always as identity primary key,
  shop text not null references facts.shops, number text not null, parent_number text, parent_id bigint references facts.products,
  sku text, name text not null, kind text, state text, brand text, options text,
  address text, path text, picture text,
  price numeric(14,2), regular_price numeric(14,2), sale_price numeric(14,2), currency text,
  listed_at timestamptz, run_id bigint not null, updated_at timestamptz not null default now(),
  unique (shop, number)
);
create index on facts.products (parent_id);
create index on facts.products (path);
create index on facts.products (lower(sku));
create extension if not exists pg_trgm;
create index on facts.products using gin (name gin_trgm_ops);
create table facts.product_categories (
  product_id bigint not null references facts.products on delete cascade, category text not null, above text,
  lowest boolean not null default true, primary key (product_id, category)
);
create index on facts.product_categories (category);
create table facts.stock (
  product_id bigint not null references facts.products on delete cascade, place text not null default 'shop',
  quantity numeric(14,3), state text, at timestamptz not null, run_id bigint not null, primary key (product_id, place)
);
create table facts.costs (
  product_id bigint not null references facts.products on delete cascade, since date not null,
  cost numeric(14,4) not null, currency text not null, supplier text, run_id bigint not null, primary key (product_id, since)
);

create table facts.orders (
  id bigint generated always as identity primary key,
  shop text not null references facts.shops, number text not null,
  channel text not null check (channel in ('till', 'online')),
  placed_at timestamptz not null, day date not null, status text not null, counted boolean not null,
  currency text not null, total numeric(14,2) not null, discount numeric(14,2), shipping numeric(14,2), tax numeric(14,2), fees numeric(14,2),
  payment text, place text, buyer text, buyer_known boolean not null default false, staff text,
  run_id bigint not null, updated_at timestamptz not null default now(),
  unique (shop, number)
);
create index on facts.orders (day, channel) include (total, counted, currency);
create index on facts.orders (placed_at desc);
create table facts.order_lines (
  order_id bigint not null references facts.orders on delete cascade, line text not null,
  product_id bigint references facts.products, choice_id bigint references facts.products,   -- the product, and its size or colour
  product_number text, choice_number text, sku text, name text not null, options text,
  quantity numeric(14,3) not null, subtotal numeric(14,2), total numeric(14,2) not null, tax numeric(14,2),
  -- As in the order, so that a sum over lines needs no other table.
  channel text not null, day date not null, counted boolean not null, currency text not null,
  primary key (order_id, line)
);
create index on facts.order_lines (product_id, day);
create index on facts.order_lines (day, channel);
create table facts.refunds (
  id bigint generated always as identity primary key,
  shop text not null references facts.shops, number text not null, order_id bigint not null references facts.orders on delete cascade,
  refunded_at timestamptz not null, day date not null, amount numeric(14,2) not null, currency text not null,
  channel text not null, counted boolean not null, run_id bigint not null, updated_at timestamptz not null default now(),
  unique (shop, number)
);
create index on facts.refunds (day, channel);
create index on facts.refunds (order_id);
create table facts.refund_lines (
  refund_id bigint not null references facts.refunds on delete cascade, line text not null,
  product_id bigint references facts.products, product_number text, name text, quantity numeric(14,3), amount numeric(14,2),
  channel text not null, day date not null, counted boolean not null, primary key (refund_id, line)
);
create index on facts.refund_lines (product_id);

-- Search. A row speaks of first_day to last_day: one day, a month, or a whole export. Rows of different lengths are never added up.
create table facts.search_pages (
  property text not null, span text not null check (span in ('day', 'month', 'period')), first_day date not null, last_day date not null,
  path text not null, address text, clicks integer not null, impressions integer not null, position numeric(8,2),
  product_id bigint references facts.products, sure boolean not null default false,   -- false: the address is an earlier one or a guess
  run_id bigint not null, primary key (property, span, first_day, last_day, path)
);
create index on facts.search_pages (product_id);
create table facts.search_words (
  property text not null, span text not null check (span in ('day', 'month', 'period')), first_day date not null, last_day date not null,
  word text not null, path text not null default '',   -- '' when the source didn't say which page
  clicks integer, impressions integer, position numeric(8,2), run_id bigint not null,
  primary key (property, span, first_day, last_day, word, path)
);
create table facts.search_totals (
  property text not null, span text not null check (span in ('day', 'month', 'period')), first_day date not null, last_day date not null,
  part text not null default 'all', value text not null default '',   -- part: all, device or country
  clicks integer not null, impressions integer not null, position numeric(8,2), run_id bigint not null,
  primary key (property, span, first_day, last_day, part, value)
);
create table facts.visits (
  site text not null, day date not null, country text not null default '', device text not null default '', came_from text not null default '',
  visits integer not null, visitors integer, views integer, run_id bigint not null, primary key (site, day, country, device, came_from)
);
-- Any other figure over time: uptime, server load, a total from ERPNext.
create table facts.measures (
  source_id bigint not null references intake.sources, name text not null, at timestamptz not null, about text not null default '',
  value numeric not null, unit text, kind text not null default 'business' check (kind in ('business', 'money', 'system', 'security')),
  run_id bigint not null, primary key (source_id, name, at, about)
);

create table facts.rankings (
  id bigint generated always as identity primary key, name text not null, made_at timestamptz not null, method jsonb not null default '{}',
  current boolean not null default false, run_id bigint not null
);
create unique index one_current_ranking on facts.rankings (current) where current;
create table facts.ranked (
  ranking_id bigint not null references facts.rankings on delete cascade, product_id bigint not null references facts.products,
  search_score numeric(5,1), growth_score numeric(5,1), search_part text, why_search text, action text,
  -- Made with sales, so only for people who may see units. Even the place tells what sells best.
  place integer not null, part text, confidence text, shop_action text,
  score numeric(5,1), sales_score numeric(5,1), commercial_score numeric(5,1), why_sales text, why_part text,
  primary key (ranking_id, product_id)
);

-- Rights ------------------------------------------------------------------------------------------------------------
-- Every question a person asks runs as one of these three, never as the application's own login. So even a mistake in
-- the application can't show sales to somebody who may not see them.
do $$ declare r text; begin
  foreach r in array array['data_open', 'data_units', 'data_money'] loop
    begin execute format('create role %I nologin', r); exception when duplicate_object or unique_violation then null; end;
    execute format('grant %I to current_user with inherit false, set true', r);
    execute format('grant usage on schema facts to %I', r);
    execute format('grant select on facts.shops, facts.products, facts.product_categories, facts.stock, facts.costs, facts.search_pages, facts.search_words, facts.search_totals, facts.visits, facts.measures, facts.rankings to %I', r);
    execute format('grant select (ranking_id, product_id, search_score, growth_score, search_part, why_search, action) on facts.ranked to %I', r);
  end loop;
end $$;
grant select on facts.orders, facts.order_lines, facts.refunds, facts.refund_lines to data_money;

-- What a question may touch, said once for each transaction: data.channels, data.costs, data.measures.
alter table facts.orders enable row level security;
alter table facts.order_lines enable row level security;
alter table facts.refunds enable row level security;
alter table facts.refund_lines enable row level security;
alter table facts.costs enable row level security;
alter table facts.measures enable row level security;
create policy channel on facts.orders for select to data_money using (channel = any (string_to_array(current_setting('data.channels', true), ',')));
create policy channel on facts.order_lines for select to data_money using (channel = any (string_to_array(current_setting('data.channels', true), ',')));
create policy channel on facts.refunds for select to data_money using (channel = any (string_to_array(current_setting('data.channels', true), ',')));
create policy channel on facts.refund_lines for select to data_money using (channel = any (string_to_array(current_setting('data.channels', true), ',')));
create policy costs on facts.costs for select to data_open, data_units, data_money using (current_setting('data.costs', true) = 'yes');
create policy kinds on facts.measures for select to data_open, data_units, data_money using (kind = any (string_to_array(current_setting('data.measures', true), ',')));

-- The sales side of the ranking counts both channels together, so it is only for people who may see both.
create view facts.ranked_place with (security_barrier) as
  select ranking_id, product_id, place, part, confidence, shop_action from facts.ranked where current_setting('data.ranking', true) = 'yes';
create view facts.ranked_money with (security_barrier) as
  select ranking_id, product_id, score, sales_score, commercial_score, why_sales, why_part from facts.ranked where current_setting('data.ranking', true) = 'yes';
grant select on facts.ranked_place to data_units, data_money;
grant select on facts.ranked_money to data_money;

-- Units without money, for people who look after stock.
create view facts.units with (security_barrier) as
  select product_id, choice_id, channel, day, quantity, order_id from facts.order_lines
  where counted and channel = any (string_to_array(current_setting('data.channels', true), ','));
grant select on facts.units to data_units, data_money;
