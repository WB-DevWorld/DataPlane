# Who may see what, and how that is kept

## Signing in

AccessLobby says who somebody is. That alone shows nothing: an administrator gives a role under "People and rights", and until then
the person sees only their own number, to pass on. Taking a role away works with the next click. The first administrator is named
on the server (`FIRST_ADMIN_ID`), never on a web page.

## Roles

The list is in [`api/src/access/rights.ts`](../api/src/access/rights.ts). In short:

| Role | Sales and orders | Channel | Costs | Data sources |
| --- | --- | --- | --- | --- |
| Super administrator | yes | both | yes | manages |
| Business owner, Management | yes | both | yes | looks |
| Store manager | yes | till only | no | no |
| Online shop manager | yes | online only | no | no |
| Sales analyst | yes | both | no | no |
| Stock manager | units, never money | both | yes | no |
| Marketing and search, Viewer | **none** | none | no | no |
| Data administrator | **none** | none | no | manages |

Everyone sees products, prices and Google searches, clicks on adverts, and which products Google Merchant Center refuses. What adverts
cost, in which currency, and the value their platforms claim has a right of its own (`ads.money`): the super administrator, business
owner, management and marketing have it. Single rights can be added to or taken from one person.

The product ranking is made from sales of both channels together. Its place, group, sales reasons and shop advice are therefore
only for people who see both; all others get the ranking by search.

A data administrator can bring in a file with sales, and sees that file until it is stored. After that they see only counts of
rows and why rows were refused, not the rows.

## Kept in two places

1. The server asks for the rights at every address. An address without a rule answers nobody.
2. Questions about the business run in PostgreSQL as one of three logins without the right to write: one sees no sales, one units,
   one money. Rows of the other channel are hidden by the database itself. The money of adverts is closed to all three, and opens through
   a view only when the person has the right. So a mistake in the program still shows nothing.

The page "Data quality" needs the right to look at data sources. Its checks on orders, money, staff, cost prices and stock appear only
for people who may see those anyway, and only for their channel. The page names what it leaves out.

Downloads go the same way as the screens and are written in the log of actions, like changes to people and sources.

## The Data Workbench

The Data Workbench ([guide](WORKBENCH.md)) is for lists of one's own: copies that people cut, sort and change. The right is
`workbench.use`; every role that may download has it. Taking a list out as a file needs `download` too.

- **Data comes in and never goes back.** The lists live in a schema of their own (`bench`). The server works there as the database role
  `data_bench`, which has no right in any other schema, neither to write nor to read. The logins that read the business data have no
  right in `bench`. Tests try both ways and must be refused (`api/tests/workbench/wall.test.ts`).
- **What comes in is what the person sees anyway.** Copies are read the same way as the screens, with the person's rights and channels.
- **A list belongs to one person.** The database shows its rows to nobody else, whatever their role on the screens.
- **A list remembers which rights its data needed.** Who loses one of them, for example costs or sales, can no longer open, change,
  copy or export that list, nor its earlier versions. The page says how many lists are closed and why. With the right they open again.
- Copying from the platform and exports are written in the log of actions.

## Keys and private data

- Keys of sources are sealed (AES-256-GCM) with `SECRETS_KEY`, are never shown again, and must be typed again when the address of the
  source, its question or its columns change.
- Signing out ends the session for good (`app.ended`): a copy of the cookie is worthless, also after a restart.
- A sign-in lasts about 15 minutes, as AccessLobby sets it. Then the browser goes there and comes back to the same screen, normally
  without a password. Whoever signed out sees the start page, and a sign-in that fails is tried once a minute at most.
- Sources can't lead to addresses inside our own network, unless the server names them in `INNER_HOSTS`.
- A call from another system (webhook) must be signed with a secret of its source. It can only start a fetch; what it sends is not stored.
- Names, phones, emails and addresses of customers are neither fetched nor stored as records. An uploaded file is kept as it came, so
  leave them out of files.
- `PRACTICE_SIGN_IN` works only on `localhost` and answers only the computer it runs on.

## What is known and accepted

- Pages may run scripts written into the page itself, because Next.js needs them. Scripts from other places are blocked.
- People who look after data sources see how many rows of each kind came in, also of orders.

Found a hole? Tell the owner of this repository privately, not in a public issue.
