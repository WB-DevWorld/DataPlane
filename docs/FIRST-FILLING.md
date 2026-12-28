# Filling the database for the first time

There are three ways, and all store rows by the same rules, so each can be repeated without harm.

- **By hand:** Data sources > Add a source > Uploaded files. Good for a few files of up to 50 MB.
- **As one package:** Data sources > Add a source > Many files at once. A `.tgz` of up to 50 MB (200 MB unpacked) with the files and one or
  more plans (`plan-1.json`, `plan-2.json`; they are taken in the order of their names): `tar --format=ustar -czf package.tgz -C folder .`
- **Many files at once,** on the server, with a plan. Described below.

Business data never goes into this repository. Copy the files to a private folder on the server and remove them afterwards.

## The plan

A JSON file that says what each file holds and which column is which:

```json
{
  "source": "First filling", "shop": "main-shop",
  "reading": { "currency": "GHS", "counted": ["completed", "refunded", "processing"] },
  "steps": [
    { "record": "products", "files": "products", "columns": { "number": "ID", "sku": "SKU", "name": "Name" } },
    { "record": "orders", "files": "orders/", "columns": { "number": "order_id", "placed_at": "date", "status": "status", "channel": "channel", "total": "total" } }
  ]
}
```

- `shop` is a short name that never changes. A connector that later fetches the same shop must use the **same name**, or every
  order is there twice.
- `files` is the beginning of a path inside the folder. With a slash at the end it means everything in that folder.
- `columns` gives our field on the left and the file's column on the right. The fields are in `api/src/intake/records.ts`, and
  the upload page shows them with an explanation.
- `counted` are the statuses that are sales. Decide this with the owner: it decides every total.
- Search files need `"reading": { "property": "example.com", "span": "day" }` in their step. `span` is `day`, `month` or `period` for one long export. If the page addresses leave out where the shop begins, add `"below": "/shop"` so that they find their products.

**Order of the steps:** products, stock, costs, orders, order_lines, refunds, refund_lines, then search, visits and the ranking.
An order's lines are refused when the order isn't there yet.

**Leave out** names, phones, emails and addresses of customers. The program refuses a buyer that looks like one, but it can't
recognise every name.

## Running it

```sh
docker compose run --rm -v /private/folder:/data:ro api node dist/load-folder.js /data/plan.json /data
```

It says for each step how many rows came, were new, changed, stayed the same or were refused. Refused rows and their reasons are
in the dashboard under Data sources.

## Checking it

Before anybody uses the figures, compare with a report that comes straight from the shop:

1. the number of orders and their total, the till and the online store each by itself;
2. the number of refunds and their total;
3. the number of products;
4. one busy month, and one order line by line.

Only a difference that somebody can explain is acceptable.
