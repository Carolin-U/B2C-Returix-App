-- Erinnerungsmails vor Ablauf der Rückgabefrist
-- Premium: 7, 3 und 1 Tag vorher. Free: eine Erinnerung, 3 Tage vorher.
-- Versand: Edge Function "send-reminders" (Resend), täglich angestoßen per pg_cron.
-- Idempotent: kann gefahrlos erneut ausgeführt werden.
--
-- Voraussetzungen (einmalig):
--   * Edge-Function-Secret RESEND_API_KEY (Resend-API-Key mit Sendeberechtigung)
--   * "reminder_secret" im Vault wird unten automatisch erzeugt (Zufallswert)

-- 1) Abmelde-Option im Profil (Standard: an)
alter table public.profiles add column if not exists reminder_emails boolean not null default true;

-- 2) Protokoll versendeter Erinnerungen → keine Doppelversände
create table if not exists public.reminder_log (
  order_id    uuid not null references public.orders(id) on delete cascade,
  stage       smallint not null,           -- 7, 3 oder 1 (Tage vor Fristablauf)
  user_id     uuid not null,
  deadline    date not null,               -- Frist zum Zeitpunkt des Versands
  sent_at     timestamptz not null default now(),
  primary key (order_id, stage)
);
create index if not exists reminder_log_user_idx on public.reminder_log (user_id);
-- Nur die Edge Function (Service-Role) liest/schreibt; für Nutzer unsichtbar.
alter table public.reminder_log enable row level security;

-- 3) Gemeinsames Secret für Cron-Aufruf und Abmelde-Links (nur im Vault)
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'reminder_secret',
  'Returix: Cron-Aufruf send-reminders + Signatur der Abmelde-Links')
where not exists (select 1 from vault.secrets where name = 'reminder_secret');

create or replace function public.get_reminder_secret()
returns text language sql security definer set search_path = '' as $f$
  select decrypted_secret from vault.decrypted_secrets where name = 'reminder_secret' limit 1;
$f$;
revoke all on function public.get_reminder_secret() from public, anon, authenticated;
grant execute on function public.get_reminder_secret() to service_role;

-- 4) Täglicher Lauf um 06:00 UTC (= 07:00 Uhr MEZ / 08:00 Uhr MESZ)
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('deadline-reminders')
where exists (select 1 from cron.job where jobname = 'deadline-reminders');

select cron.schedule(
  'deadline-reminders',
  '0 6 * * *',
  $$
  select net.http_post(
    url     := 'https://bbhxtsvjfwmifihxpknn.supabase.co/functions/v1/send-reminders',
    body    := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_secret')
    ),
    timeout_milliseconds := 60000
  );
  $$
);
