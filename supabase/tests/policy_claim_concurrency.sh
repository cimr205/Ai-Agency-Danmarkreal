#!/usr/bin/env bash
# Two workers race for the last slot of a daily cap: exactly one action may be
# claimed for policy execution; the rest stay waiting for a human.
set -euo pipefail
db_url="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
psql "$db_url" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.companies(id,name) values('84000000-0000-0000-0000-000000000001','Policy race Co');
insert into auth.users(id,email) values('84000000-0000-0000-0000-000000000002','policy-race@test.local');
update public.profiles set company_id='84000000-0000-0000-0000-000000000001' where user_id='84000000-0000-0000-0000-000000000002';
delete from public.user_roles where user_id='84000000-0000-0000-0000-000000000002';
insert into public.user_roles(user_id,role,company_id) values('84000000-0000-0000-0000-000000000002','owner','84000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.role','authenticated',false), set_config('request.jwt.claim.sub','84000000-0000-0000-0000-000000000002',false);
set role authenticated;
select public.grant_ai_action_policy('crm.lead.create','Opret leads fra formularer','{}',null,null,1);
reset role;
insert into public.autopilot_actions(company_id,user_id,action_id,action_type,category,headline,status,execution_function,execution_payload,idempotency_key)
select '84000000-0000-0000-0000-000000000001','84000000-0000-0000-0000-000000000002','race-'||g,'crm.lead.create','crm','Lead','awaiting_approval','crm.lead.create',
  jsonb_build_object('name','Lead '||g,'email','lead'||g||'@test.local'),'race-'||g
from generate_series(1,8) g;
SQL

for id in $(psql "$db_url" -At -c "select id from public.autopilot_actions where company_id='84000000-0000-0000-0000-000000000001'"); do
  psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='service_role'; select public.claim_ai_action_by_policy('$id','84000000-0000-0000-0000-000000000001');" >/dev/null &
done
wait

psql "$db_url" -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if (select count(*) from public.autopilot_actions where company_id='84000000-0000-0000-0000-000000000001' and status='executing' and executed_by_policy)<>1 then
    raise exception 'daily cap of 1 let % actions through', (select count(*) from public.autopilot_actions where company_id='84000000-0000-0000-0000-000000000001' and status='executing');
  end if;
  if (select count(*) from public.autopilot_actions where company_id='84000000-0000-0000-0000-000000000001' and status='awaiting_approval')<>7 then
    raise exception 'actions over the cap did not stay waiting';
  end if;
end $$;
SQL
echo "policy claim concurrency: OK"
