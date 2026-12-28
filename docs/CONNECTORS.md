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
- When a source moves figures from one row of a day to another, name the day in `days`, so that the old row goes away (visits and adverts only). A whole list of products on a platform names its moment in `since`, so that products no longer listed go away.
- Ask only for the fields you need. Never deliver names, phones, emails or addresses of customers.
- Use only `work.fetch`. A connection of another kind goes to the address that `resolve` in `network.ts` gives, and nowhere else. A setting that says where a key goes, and is no web address, is marked `leads`. Throw `Trouble` with words a person can act on, and never put a key in an address or in a message.

`ask.ts` holds small helpers and `google.ts` the sign-in for Google; they are no sources by themselves.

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

## Google Analytics 4

**Key:** in Google Cloud, switch on the Google Analytics Data API, make a service account without any role, and make a JSON key for it. In Google Analytics, add its email address under Admin > Property access management with the role **Viewer**. We ask only for the scope `analytics.readonly`. The property number is the one with digits only, not the code that begins with `G-`.

Fetched for each day until yesterday: visits (`sessions`), visitors (`totalUsers`) and page views, by country, device and channel (`sessionDefaultChannelGroup`). The first fetch begins with the first day that has visits. Google has no mark for a final day and still corrects the newest ones, so the last 3 days are read again each time.

- Don't add up visitors: one person with two devices, or on two days, is in two rows.
- Google may leave out very small groups or put rare ones together as `(other)`. What it doesn't know it calls `(not set)`.
- Days are days in the time zone of the property.
- If the same website also comes from Umami, they are two websites here. The page with visits shows the one with more.

## Google Ads

**Key:** in Google Cloud, switch on the Google Ads API, make a service account without any role, and make a JSON key for it. In Google Ads, add its email address under Admin > Access and security with read-only access. Google's scope `adwords` has no reading-only form, so that access level is what keeps the key from changing anything. Google also wants a **developer token** from the API Center of a manager account; organisations in Google's trial without tokens leave the box empty. If the key belongs to a manager account, give that number too.

Fetched for each day until yesterday and each campaign (API v26): cost, clicks, impressions, conversions and their value, in the currency of the account. The first fetch asks for 36 months, because Google keeps single days for 37. Google adds a purchase to the day of the click, so the last 30 days are read again and replace the old rows; purchases that come later than that are missed.

## Google Merchant Center

The old Content API for Shopping was switched off on 18 August 2026. This uses its successor, the Merchant API (reports v1).

**Key:** in Google Cloud, switch on the Merchant API, make a service account without any role, and make a JSON key for it. In Merchant Center, add its email address under Settings > Access and services > People and access with the right **Read-only**. Google also asks that the Cloud project is registered once with the Merchant Center (`developerRegistration:registerGcp`), by somebody with the right Admin. We don't do that for you, because this connector only reads.

| Offer | What is fetched |
|---|---|
| Products | All products each time: shown, limited, refused or pending, and the reasons. A product that is there for several countries and not in the same state counts as limited. Products no longer there go here too. |
| Clicks on free listings | For each day: clicks, impressions and conversions. Clicks on paid adverts are left out, because Google Ads brings them. |

- A product is found by its number or its SKU in the shop named here, large and small letters alike. If two products fit, none is taken. If a plugin puts letters before the number (`gla_12`), name them in the settings.
- Reasons are Google's codes in plain letters, such as *image link broken*.
- Use one Merchant Center for each shop name. With two, the same product number would overwrite itself.

## Meta Ads (Facebook and Instagram)

**Key:** in the business settings, make a system user, give it the ad account with *View performance* only, and make a token with the permission `ads_read` only. If the app has *Require App Secret* switched on, give the app secret too.

Fetched for each day until yesterday and each campaign (Marketing API v27.0): spend, impressions, clicks (all clicks, not only those to the website), purchases and their value, in the currency of the account. The first fetch asks for 36 months; Meta gives 37. Meta corrects its figures for 28 days, so the last 30 are read again.

- Meta names one purchase in several ways. One of them is taken, the widest first (`omni_purchase`), and none are added up. Without a purchase the field stays empty.
- Meta answers "too many questions" and "wrong token" with the same fault, so both are tried again.

**For all adverts:** each platform claims every customer it touched, so purchases of two platforms are never added up, and the value they claim is never added to sales. A file or a web address can bring the same two records, *Adverts* and *Products on Google and other platforms*; it needs columns for the platform and the account.

## Cloudflare

**Key:** My Profile > API Tokens > Create Token > Custom token, with **Account Analytics: Read** and nothing else, limited to the account that is needed. The Zone ID stands on the website's Overview page.

Fetched for each website and day, until yesterday: requests, page views, visitors, threats and visits. Threats are of the kind *security*, the others *system*. How far back it goes depends on the plan and is asked from Cloudflare itself; visits go back about a month.

## Umami

**Key:** an API key, or on versions without them the name and password of a user who may only view (role *View only*, in a team that has the website). For Umami Cloud the address is `https://api.umami.is/v1`.

Fetched for each day (in UTC), until yesterday: visits, visitors and page views, for the whole website. Not by country or origin: those lists can't be put together without counting visits twice.

## Other web address (JSON or CSV)

**Key:** if one is needed, one that may only read. It is sent in the header you name. An address that holds a key is refused.

Fetches one whole list each time. It takes one page: a service that cuts its list into pages needs a connector of its own. Switch on the one offer that fits; *Test* says which do. Only named columns are stored.

## Other web address (XML)

Like JSON or CSV above, with the name of the element that is repeated, such as `item`. A column is the name of an element inside it, written exactly as in the file (`g:price`); an attribute has `@` before its name (`@id`). Names that a file defines for itself (entities) are never filled in, so a small file can't grow into a huge one, and no other file can be read through it.

## Database (PostgreSQL, MySQL, MariaDB)

**Key:** a user of its own who may only read, and only the tables or views that are needed.

One `SELECT` statement is asked and all its rows are fetched each time, 1,000 at a time. Give the columns our names in the statement, or name them in the settings. Then switch on the one offer that fits.

- It only reads: the database itself is told so (a read-only transaction), and it takes one statement only. That is a second lock, not the first: some functions and rights of a database reach further, so the user's own rights matter most.
- PostgreSQL may work 2 minutes on each part of the rows, MySQL and MariaDB 5 minutes on all of them, our storing included.
- With TLS the certificate must be valid for the server's name. If the provider has a certificate authority of its own, paste its CA certificate. Without TLS others on the way can read the password and the data: only for a database in our own network.
- A database inside our own network must be named on the server with its port: `INNER_HOSTS=db.internal:5432`.
- A moment without a time zone is taken as Ghana's time (UTC).
- Faults are said in our words, with the code of the database only. Its own words can hold values from its tables.

## Webhooks

Every source that fetches can also be called by the other system when something is new. On the page of the source, choose **Webhook > Switch on**. The address is `https://<our address>/api/hooks/<number of the source>`; the secret is shown once.

- The call must be signed: HMAC-SHA256 of the body with the secret, as base64 in `X-WC-Webhook-Signature`, or as hex in `X-Signature-256`, with or without `sha256=`. The body may have 1 MB.
- What is sent is neither believed nor stored. A good call only puts everything that is switched on for this source on the waiting list, like *Fetch now*, at most once a minute. Calls in between are answered and dropped, so keep a schedule too: it brings what they spoke of.
- A wrong signature, an unknown source and a source without a secret all get the same answer, 401.
- **WooCommerce:** Settings > Advanced > Webhooks > Add webhook, one for *Order updated* and one for *Product updated*, both with this address and secret. When it is saved, WooCommerce sends a test without a signature. We refuse it, so WooCommerce shows a fault with 401 once; real calls are signed. It switches a webhook off by itself after more than 5 failed calls in a row.
