# Meta ad strategies: what it takes to switch them on

Off by default at three levels: the company's own switch, the scheduler, and the execution flag.

1. Apply `supabase/migrations/20261231100000_meta_strategies.sql` (after the video engine migrations).
2. Deploy `meta-strategies`, `meta-sync`, `meta-publish-campaign`, `ai-operating-manager` (shared ad executor).
3. Secrets: `META_STRATEGY_CRON_SECRET` (new, random). Leave `META_STRATEGY_EXECUTION` unset at first: proposals only.
4. Schedule once an hour with pg_cron:

   ```sql
   select cron.schedule('meta-strategies', '7 * * * *', $$
     select net.http_post(
       url := 'https://<project>.supabase.co/functions/v1/meta-strategies',
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'meta_strategy_cron_secret'), 'Content-Type', 'application/json'),
       body := '{}'::jsonb)
   $$);
   ```

5. Compare the proposals with Ads Manager on your own account. Only then set `META_STRATEGY_EXECUTION=on`.
6. Customers' ad accounts require Meta App Review for `ads_management`.

Limits of the first version: DKK ad accounts, campaign-level daily budgets, three automated rules.
The ceilings cannot be a hard invoice limit, because Meta reports spend late and budgets can be changed
outside this system. A company that needs one must set it on the ad account at Meta.
