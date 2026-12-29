# Video engine: what it takes to switch on

Nothing paid happens until all of the first three are true.

| Setting (Supabase secret) | For |
|---|---|
| `UGC_VIDEO_ENABLED=true` | allows renders and AI faces |
| `OPENROUTER_API_KEY` with credit | video and image generation |
| a spending cap per company (set in the app by a system admin) | hard monthly limit, 0 by default |
| `UGC_CRON_SECRET` | the scheduler |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `SOCIAL_TOKEN_ENCRYPTION_KEY`, `APP_URL` | posting to Instagram |

Meta app: add "Instagram API with Instagram Login", register
`<APP_URL>/da/app/marketing/studio` as redirect URI. Accounts other than your
own test accounts need Advanced Access (Meta App Review).

## Scheduler

Posts go out at their chosen minute only if the engine is called every minute.
Run once in the SQL editor after deploying (needs `pg_cron` and `pg_net`):

```sql
select vault.create_secret('<UGC_CRON_SECRET>', 'ugc_cron_secret');
select cron.schedule('ugc-engine', '* * * * *', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/ugc-engine',
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'ugc_cron_secret')),
    body := '{"action":"tick"}'::jsonb,
    timeout_milliseconds := 60000);
$$);
```

## Not yet proven

No paid request and no real Instagram post has been made. First test: one
5-second video with an AI face (about 0.40 USD), then one post on your own
professional Instagram account.
