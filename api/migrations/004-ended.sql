-- Sessions that a person signed out of. A copy of their cookie then stays worthless, also after a restart or on a second copy of the server.
create table app.ended (print bytea primary key, until timestamptz not null);
