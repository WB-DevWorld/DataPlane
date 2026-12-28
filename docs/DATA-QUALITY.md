# Data quality

The page "Data quality" shows what is missing or doesn't fit in the data. It needs the right "See data sources and their history",
and looks at everything we hold, not only at chosen dates. The checks are in `api/src/insight/quality.ts`.

Each check says what was counted, how many are affected out of how many, why it matters, what to do, and up to 20 examples.
**A listed row is a question, not yet a fault:** a product can rightly have no brand, and a shop is closed on some days.

| Group | What is checked | Who sees it |
| --- | --- | --- |
| Products | no category, brand, price or SKU; the same SKU twice | who sees products |
| Products | no cost price | who sees cost prices |
| Stock | in stock but none counted; out of stock but some counted; product marked out while a size or colour is in | who sees stock |
| Orders | lines without a known product; no payment or place; lines that don't add up to the total; the same order under two shop names | who sees sales in money, for their channel |
| Orders | no member of staff | also needs the right to see staff |
| Orders | days without any sale between the first and the last | who sees units, for their channel |
| Google | pages that lead to no product | who sees Google searches |
| Imports | newest day of each kind of data; refused rows; rows that came again unchanged | each kind only for who sees such data |

Counts of refused and repeated rows can't be split by channel. Those of orders and refunds are therefore only for people who see both.

**How the total of an order is checked:** products + delivery + fees must give the total, to 0.05. Shops write tax and discounts
either into the lines or beside them, and we can't know which, so both ways are accepted. A fault that is exactly as large as the
tax or the discount is therefore not found.

## What people type

Searches on "Google and visits" are sorted by the words in them (`api/src/insight/intent.ts`): buying, learning, finding a shop, our
own name, or can't tell. The first list that fits wins, in that order, but our own name comes before all others. It is named in
`OWN_NAMES`. A brand is found when all its words stand together in the search; of several the longest counts. Brands of a single
letter, or of digits only, are not looked for. All this is a rule, not a measurement.
