#!/usr/bin/env bash
# Ten concurrent workers try to claim two posts on the same account whose
# policy allows one post per day: exactly one claim may succeed.
set -euo pipefail
db_url="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
psql "$db_url" -v ON_ERROR_STOP=1 -q <<'SQL'
insert into public.companies(id,name) values('87000000-0000-0000-0000-00000000000a','Social concurrency');
insert into public.social_accounts(id,company_id,platform,external_account_id) values('87000000-0000-0000-0000-0000000000c1','87000000-0000-0000-0000-00000000000a','tiktok','op_conc');
insert into public.social_automation_policies(social_account_id,company_id,max_posts_per_day,min_minutes_between_posts,mode) values('87000000-0000-0000-0000-0000000000c1','87000000-0000-0000-0000-00000000000a',1,0,'auto');
insert into public.social_posts(id,company_id,social_account_id,platform,status,source_asset_id,media_url,media_mime,caption,prompt_version,model,payload_hash,approval_required,idempotency_key) values
 ('87000000-0000-0000-0000-0000000000d1','87000000-0000-0000-0000-00000000000a','87000000-0000-0000-0000-0000000000c1','tiktok','approved','u1','https://cdn.test/1.mp4','video/mp4','a','social-caption@1','claude-sonnet-5-5','h1',false,'conc-1'),
 ('87000000-0000-0000-0000-0000000000d2','87000000-0000-0000-0000-00000000000a','87000000-0000-0000-0000-0000000000c1','tiktok','approved','u2','https://cdn.test/2.mp4','video/mp4','b','social-caption@1','claude-sonnet-5-5','h2',false,'conc-2');
SQL
for i in $(seq 1 10); do
  post="87000000-0000-0000-0000-0000000000d$(( (i % 2) + 1 ))"
  psql "$db_url" -v ON_ERROR_STOP=1 -qAt -c "set role service_role; select public.social_claim_post_for_publish('87000000-0000-0000-0000-00000000000a','$post')->>'ok';" &
done | sort | uniq -c
wait
psql "$db_url" -v ON_ERROR_STOP=1 -q <<'SQL'
do $$ begin
  if (select count(*) from public.social_posts where social_account_id='87000000-0000-0000-0000-0000000000c1' and status='scheduling') <> 1 then
    raise exception 'expected exactly one claimed post, got %', (select count(*) from public.social_posts where social_account_id='87000000-0000-0000-0000-0000000000c1' and status='scheduling');
  end if;
  if (select sum(attempt_count) from public.social_posts where social_account_id='87000000-0000-0000-0000-0000000000c1') <> 1 then
    raise exception 'a refused claim changed attempt_count';
  end if;
end $$;
delete from public.companies where id='87000000-0000-0000-0000-00000000000a';
SQL
echo "social claim concurrency: OK"
