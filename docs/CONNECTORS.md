# Connectors

A connector is one kind of source: a shop, a business system, an analytics service. Each is one file in `api/src/intake/kinds/`.

## Adding a kind of source

1. Write `api/src/intake/kinds/<kind>.ts`. It gives a `Connector` (see `api/src/intake/connector.ts`): its name, the boxes on the form (`settings`), what it can deliver (`offers`), `test` and `pull`.
2. Add it to the list in `kinds/index.ts`. The form, schedule, checks, history and retries come by themselves.
3. Add a test in `api/tests/kinds/` with a pretend server. No test may ask a real shop or service.

Rules for `pull`:

- Deliver rows whose keys are the field names in `records.ts`. What the source doesn't say stays empty, never zero. Leave a key out completely if the source knows nothing of it: then an earlier value stays.
- Give batches oldest first, each with a `cursor` that says where to go on. Rows and cursor are stored together. A batch may be delivered twice without harm.
- When the pages can shift while you read, go on from the last moment seen (`onward` in `ask.ts`), not from a page number.
- Look back a little at the end, so that late changes still arrive.
- One question can fill several records: a batch may name its own `record`. Give what is pointed at first: orders, then their lines.
- Ask only for the fields you need. Never deliver names, phones, emails or addresses of customers.
- Use only `work.fetch`. Throw `Trouble` with words a person can act on, and never put a key in an address or in a message.

`ask.ts` holds small helpers and is no source by itself.

## WooCommerce shop

**Key:** WooCommerce > Settings > Advanced > REST API > Add key, with the permission **Read**. The key belongs to a WordPress user, who must be allowed to see orders and products (shop manager). Both parts are sent in a header, never in the address. Some hosts remove that header; then the shop refuses the key although it is right. The shop needs a WooCommerce version that knows `modified_after`, and WordPress must not use plain permalinks.

| Offer | What is fetched |
|---|---|
| Products, sizes and colours | Changed products with their variations, categories and brands. Once a week all of them, because a new price of a variation doesn't always mark its product as changed. |
| Stock | All products and variations each time, because stock can change without marking the product. Stock that is counted only for the whole product is given for the product, not again for each size. |
| Orders | Changed orders, their lines and their refunds, in one go. The bin is read too, so that an order thrown away stops counting. |

- **Till or online:** an order is a till sale when `created_via` or the name of one of its hidden fields holds one of the words in the setting (at first: `vitepos`, `_vtp_`). *Test* shows how the newest orders would be divided. Look at it before the first fetch: a stored order can't move to the other channel later.
- **Privacy:** the shop is asked only for named fields, so billing and shipping details and notes are never sent to us. The buyer is the customer's number in the shop; guests have none. Hidden fields do come along in the answer, but only the branch and the cashier's number are kept, and only if a person names those fields.
- The order number is the shop's own `id`, also when a plugin shows another number.
- A line taken out of an order, or a refund that was deleted, goes here too when the order is fetched again. An order deleted for good can't be seen any more: what was stored stays. Put it in the bin instead.

## ERPNext

**Key:** make a user of its own with a role that may only **read** Item, Item Group, Bin, Sales Invoice and POS Invoice (and Item Price if you use a price list). Then: that user > Settings > API Access > Generate Keys.

| Offer | What is fetched |
|---|---|
| Items | Changed items with group, brand and whether they are a variant. No selling prices. |
| Stock | The quantity in each warehouse (Bin), all of it each time. |
| Cost prices | The value of the stock divided by its quantity. Or, if you name a buying price list, its prices; prices for another unit than the item's stock unit (a box) are left out. |
| Sales and returns | Submitted and cancelled invoices with their lines. Drafts are left out. |

- **Till or online:** POS Invoices and Sales Invoices marked as POS are till. The setting says what all others are.
- **No double counting:** ERPNext adds up POS Invoices in Sales Invoices. When POS Invoices are read, those sums are left out.
- If the same sales also come from a shop, don't switch on sales here as well.
- All returns are fetched after all sales. A return that names no invoice is refused and shown under refused rows. A cancelled return gets the amount 0.
- **Privacy:** in ERPNext a customer's number is mostly their name. It is asked for only if you fill in the secret word, and then only a keyed print of it is kept.

## Google Search Console

**Key:** in Google Cloud, switch on the Search Console API, make a service account without any role, and make a JSON key for it. In Search Console, add its email address under Settings > Users and permissions with the right **Restricted**. We ask only for the scope `webmasters.readonly`.

Fetched for each day: totals, pages, searches, devices and countries, from web search. The first fetch asks for 16 months, one day at a time for pages and searches. Google's data is late by 2 to 3 days. Only final days are taken, and the last 3 final days are read again each time.

- Google hides rare searches and gives only the top rows (at most 50,000 for each day). So pages and searches add up to less than the totals.
- Days are days in California, not in Ghana.
- Addresses that differ only after `?` or `#`, or only in the host, are one page here; their figures are added up.
- Searches are kept without the page. Both forms together would be counted twice.

## Cloudflare

**Key:** My Profile > API Tokens > Create Token > Custom token, with **Account Analytics: Read** and nothing else, limited to the account that is needed. The Zone ID stands on the website's Overview page.

Fetched for each website and day, until yesterday: requests, page views, visitors, threats and visits. Threats are of the kind *security*, the others *system*. How far back it goes depends on the plan and is asked from Cloudflare itself; visits go back about a month.

## Umami

**Key:** an API key, or on versions without them the name and password of a user who may only view (role *View only*, in a team that has the website). For Umami Cloud the address is `https://api.umami.is/v1`.

Fetched for each day (in UTC), until yesterday: visits, visitors and page views, for the whole website. Not by country or origin: those lists can't be put together without counting visits twice.

## Other web address (JSON or CSV)

**Key:** if one is needed, one that may only read. It is sent in the header you name. An address that holds a key is refused.

Fetches one whole list each time. It takes one page: a service that cuts its list into pages needs a connector of its own. Switch on the one offer that fits; *Test* says which do. Only named columns are stored.
