-- Garantie-Tresor: Rechnungs-Upload + Verknüpfung mit Bestellungen
-- Paket-Tracking: automatisch aus Versandmails angelegte Sendungen
-- Idempotent: kann gefahrlos erneut ausgeführt werden.

alter table public.warranties add column if not exists order_id uuid references public.orders(id) on delete set null;
alter table public.warranties add column if not exists invoice_path text;   -- Pfad im Bucket "invoices": <user_id>/<datei>
alter table public.warranties add column if not exists invoice_name text;   -- ursprünglicher Dateiname

alter table public.shipments add column if not exists source text not null default 'manual'; -- 'manual' | 'email'
create index if not exists shipments_user_tracking_idx on public.shipments (user_id, tracking_number);

-- Privater Bucket für Rechnungen (max. 10 MB, PDF und Bilder)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 10485760,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Jede Person sieht und verwaltet nur Dateien im eigenen Ordner <user_id>/
drop policy if exists "invoices: own folder select" on storage.objects;
drop policy if exists "invoices: own folder insert" on storage.objects;
drop policy if exists "invoices: own folder update" on storage.objects;
drop policy if exists "invoices: own folder delete" on storage.objects;
create policy "invoices: own folder select" on storage.objects for select to authenticated
  using (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "invoices: own folder insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "invoices: own folder update" on storage.objects for update to authenticated
  using (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "invoices: own folder delete" on storage.objects for delete to authenticated
  using (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text);
