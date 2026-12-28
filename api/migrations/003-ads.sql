-- Adverts by day and campaign, as each platform counts them. Two platforms can claim the same customer, so they are never added up.
create table facts.ads (
  platform text not null, account text not null,
  campaign text not null,                    -- its number where there is one, because a name can change
  day date not null, name text,
  clicks integer, impressions integer, conversions numeric(16,6),   -- parts of one, when several clicks share it
  -- Money, hidden from the three logins below. conversion_value is what the platform claims, and no sale of ours.
  currency text, cost numeric(16,6), conversion_value numeric(16,6),
  run_id bigint not null, primary key (platform, account, campaign, day),
  check (currency is not null or cost is null and conversion_value is null)
);
create index on facts.ads (day);
-- What a platform such as Google Merchant Center says of our products.
create table facts.listings (
  shop text not null references facts.shops, platform text not null,
  number text not null,                      -- as the platform has it: our product number or SKU
  name text, state text not null check (state in ('approved', 'limited', 'refused', 'pending')), reasons text[],
  at timestamptz not null, run_id bigint not null, primary key (shop, platform, number)
);

grant select (platform, account, campaign, day, name, clicks, impressions, conversions, run_id) on facts.ads to data_open, data_units, data_money;
grant select on facts.listings to data_open, data_units, data_money;
-- Said once for each transaction, like data.costs.
create view facts.ads_money with (security_barrier) as
  select platform, account, campaign, day, currency, cost, conversion_value from facts.ads where current_setting('data.ads', true) = 'yes';
grant select on facts.ads_money to data_open, data_units, data_money;
