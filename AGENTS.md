# Rules for everyone who changes this repository

1. It is public. Never add business data, real figures, customer details, server addresses, keys or passwords: not in code, samples, pictures, commit messages or pull requests. Samples in tests are made up.
2. A new address in the API says who may use it (`Needs`, `AnyPerson` or `Everybody`). Questions about the business go through `Database.read`, never through the application's own login.
3. A new column with sales in it goes to the role `data_money` only (or `data_units` for units), in a new migration.
4. Never change a migration that has run on a server. Write the next one.
5. A new kind of source: [docs/CONNECTORS.md](docs/CONNECTORS.md).
6. GitHub Actions: only `staging.yml` and `production.yml`, started by hand. `production.yml` only after the owner's yes to that very release. Nothing that runs by itself, because the account's queue is shared.
7. The Data Workbench only takes data in. Its lists stay in the schema `bench`, reached with `Database.bench` and only from `api/src/workbench`. Nothing outside reads them, and `data_bench` never gets a right outside `bench`.
