-- Returix: bestellte Artikel je Bestellung (inbound-order v21)
-- items = [{ name, variant?, qty?, price?, image_path? }], image_path liegt im privaten Bucket order-images.

alter table public.orders add column if not exists items jsonb;

-- Privater Bucket für Produktfotos (Ordner = Nutzer-ID). Schreiben nur über die Edge Function (Service-Role).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-images', 'order-images', false, 2000000, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do nothing;

-- Nutzer dürfen nur ihre eigenen Fotos lesen (für signierte URLs in der App) und löschen.
drop policy if exists "order-images: eigene lesen" on storage.objects;
create policy "order-images: eigene lesen" on storage.objects
  for select to authenticated
  using (bucket_id = 'order-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "order-images: eigene loeschen" on storage.objects;
create policy "order-images: eigene loeschen" on storage.objects
  for delete to authenticated
  using (bucket_id = 'order-images' and (storage.foldername(name))[1] = auth.uid()::text);
