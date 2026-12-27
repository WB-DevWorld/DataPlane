-- A made-up shop with 10,000 products, 350,000 orders and about 1,050,000 lines over three years, to see how fast answers stay.
-- psql "$DATABASE_URL" -f tests/load/fill.sql   on an empty, migrated database.
select setseed(0.42);
insert into facts.shops values ('load', 'load');
insert into intake.sources (kind, name, shop) values ('files', 'Load', 'load');
insert into intake.runs (source_id, dataset, record, why, state) values (1, 'orders', 'orders', 'upload', 'done');
insert into facts.products (shop, number, sku, name, kind, state, brand, price, currency, path, run_id) select 'load', n::text, 'SKU' || n, 'Product ' || n, 'simple', 'publish', 'Brand ' || n % 200, 1 + n % 500, 'GHS', '/product/' || n, 1 from generate_series(1, 10000) n;
insert into facts.product_categories select id, 'Category ' || (id * k) % 300, null, true from facts.products, generate_series(1, 2) k on conflict do nothing;
insert into facts.stock select id, 'shop', (random() * 100)::int, 'in', now(), 1 from facts.products;
insert into facts.orders (shop, number, channel, placed_at, day, status, counted, currency, total, payment, run_id)
  select 'load', n::text, case when n % 5 = 0 then 'online' else 'till' end, t, t::date, 'completed', true, 'GHS', 0, case when n % 3 = 0 then 'Card' else 'Cash' end, 1 from (select n, timestamptz '2024-01-01 08:00Z' + n * interval '4.5 minutes' as t from generate_series(1, 350000) n) x;
insert into facts.order_lines (order_id, line, product_id, product_number, name, quantity, subtotal, total, channel, day, counted, currency)
  select o.id, k::text, p, p::text, 'Product ' || p, 1 + (k % 3), 20, 20, o.channel, o.day, true, 'GHS' from facts.orders o, generate_series(1, 3) k, lateral (select 1 + (power(random(), 2) * 9998)::int + 0 * o.id as p) r;
update facts.orders o set total = 60;
insert into facts.search_pages (property, span, first_day, last_day, path, clicks, impressions, position, product_id, sure, run_id) select 'load', 'day', d, d, '/product/' || n, n % 7, 100, 5, n, true, 1 from generate_series(1, 1000) n, generate_series(date '2026-07-01', date '2026-12-01', '1 day') d;
analyze;
