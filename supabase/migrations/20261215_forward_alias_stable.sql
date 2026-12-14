-- Weiterleitungsadresse bleibt dauerhaft gleich.
-- 1) Ein einmal gesetzter forward_alias kann nicht mehr geändert oder gelöscht werden
--    (die Datenbank behält still den alten Wert, egal was die App schickt).
-- 2) Frühere Adressen bleiben gültig: profile_aliases ordnet jede je vergebene Adresse der Person zu.

create table if not exists public.profile_aliases (
  alias      text primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.profile_aliases enable row level security;
-- keine Policies: nur Service-Role (inbound-order) liest die Tabelle

insert into public.profile_aliases (alias, user_id)
select forward_alias, id from public.profiles where forward_alias is not null
on conflict do nothing;

create or replace function public.keep_forward_alias()
returns trigger language plpgsql as $$
begin
  if old.forward_alias is not null then
    new.forward_alias := old.forward_alias;
  end if;
  return new;
end $$;

create or replace function public.record_forward_alias()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.forward_alias is not null then
    insert into public.profile_aliases (alias, user_id) values (new.forward_alias, new.id)
    on conflict do nothing;
  end if;
  return null;
end $$;

drop trigger if exists profiles_keep_forward_alias on public.profiles;
create trigger profiles_keep_forward_alias
  before update of forward_alias on public.profiles
  for each row execute function public.keep_forward_alias();

drop trigger if exists profiles_record_forward_alias on public.profiles;
create trigger profiles_record_forward_alias
  after insert or update of forward_alias on public.profiles
  for each row execute function public.record_forward_alias();
