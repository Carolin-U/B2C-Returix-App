-- Teilretouren: welche Artikel (Index in orders.items) zurückgeschickt wurden.
-- NULL = ganze Bestellung. Idempotent.
alter table public.returns add column if not exists items jsonb;
comment on column public.returns.items is 'Indizes der zurückgeschickten Artikel aus orders.items; NULL = ganze Bestellung';
