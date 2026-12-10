-- Persönliche Weiterleitungs-Adressen: <forward_alias>@in.returix.de
-- Idempotent: kann gefahrlos erneut ausgeführt werden.
alter table public.profiles add column if not exists forward_alias text;
create unique index if not exists profiles_forward_alias_key on public.profiles (forward_alias);
