-- Mail-Import zuverlässig alle 2 Minuten anstoßen.
-- GitHubs eigener Zeitplan (cron im Workflow) wird bei kleinen Repos stark gedrosselt.
-- Deshalb löst Supabase den Workflow per GitHub-API (workflow_dispatch) selbst aus.
-- Voraussetzung: Secret "github_dispatch_token" im Supabase Vault
--   (Fine-grained Token, nur Repo B2C-Returix-App, Actions: Read and write).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('mail-import-dispatch')
where exists (select 1 from cron.job where jobname = 'mail-import-dispatch');

select cron.schedule(
  'mail-import-dispatch',
  '*/2 * * * *',
  $$
  select net.http_post(
    url     := 'https://api.github.com/repos/Carolin-U/B2C-Returix-App/actions/workflows/mail-import.yml/dispatches',
    body    := '{"ref":"main"}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_dispatch_token'),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'returix-supabase-cron',
      'Content-Type', 'application/json'
    )
  );
  $$
);
