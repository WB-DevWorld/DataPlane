# DataPlane

One place where a business sees what it sells, what people look for, and what to do next. It brings together sales from
tills and online shops, stock, cost prices, Google searches and website visits, and shows each person only what their
role allows.

**This repository is public and holds code only.** No business data, figures, customer details, server addresses or
keys, also not in tests, commit messages or pull requests. See [AGENTS.md](AGENTS.md).

| Folder | What it is |
| --- | --- |
| `api/` | NestJS server: sign-in, rights, data sources, figures. PostgreSQL behind it. |
| `web/` | Next.js dashboard. It asks the server for everything and holds no data itself. |
| `docs/` | How to connect sources, and how the whole works. |

## Try it on your own computer

Needs Node 22 or newer, pnpm and PostgreSQL 16 or newer.

```sh
pnpm install
cd api
export DATABASE_URL=postgres://postgres@127.0.0.1:5432/data   # an empty database
export ORIGIN=http://localhost:3000 PRACTICE_SIGN_IN=on-my-own-computer SECRETS_KEY=$(openssl rand -base64 32)
pnpm build && pnpm migrate && WORKER=inside pnpm start
```

`PRACTICE_SIGN_IN` lets you choose any role without a password. It works on `localhost` only; a server refuses to start with it.

## What it keeps to

- Physical store and online store are never mixed. Every question names its channel, and the database checks it again.
- Rights are enforced on the server and once more by PostgreSQL itself, also in downloads.
- Unknown is empty, never zero. Currencies are never added up. Google's days and its long exports are never added up.
- A file or fetch that comes twice changes nothing. A changed record keeps how it was before.
- A row that can't be right is refused with a reason that people can read.

## Tests

`cd api && pnpm typecheck && pnpm test` needs a PostgreSQL at `TEST_POSTGRES` (usually `postgres://postgres@127.0.0.1:5432`),
where each test file makes a database of its own and removes it. All samples in the tests are made up.
