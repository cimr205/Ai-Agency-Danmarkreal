#!/usr/bin/env bash
set -euo pipefail
db_url="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
psql "$db_url" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.companies(id,name) values('30000000-0000-0000-0000-000000000001','Concurrency Co');
insert into auth.users(id,email) values('30000000-0000-0000-0000-000000000002','concurrency@test.local');
update public.profiles set company_id='30000000-0000-0000-0000-000000000001' where user_id='30000000-0000-0000-0000-000000000002';
insert into public.meta_connections(id,company_id,status) values('30000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000001','connected');
insert into public.meta_ad_accounts(id,company_id,meta_connection_id,account_id,account_name) values('30000000-0000-0000-0000-000000000004','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','concurrent','Concurrent');
insert into public.customers(id,company_id,name,email,record_type,status,created_by) values('30000000-0000-0000-0000-000000000005','30000000-0000-0000-0000-000000000001','Deal Customer','deal@test.local','customer','customer','30000000-0000-0000-0000-000000000002');
insert into public.deals(id,company_id,customer_id,title,value,stage,created_by) values('30000000-0000-0000-0000-000000000006','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000005','Concurrent deal',100,'negotiation','30000000-0000-0000-0000-000000000002');
insert into public.invoices(id,company_id,customer_id,invoice_number,amount,status,created_by) values('30000000-0000-0000-0000-000000000007','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000005','CONCURRENT-1',100,'sent','30000000-0000-0000-0000-000000000002');
insert into public.workflows(id,company_id,created_by,trigger_event,action_type,description,is_active,steps)
values('30000000-0000-0000-0000-000000000008','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002','test.external','workflow_steps','Worker claim test',true,'[{"type":"webhook","url":"https://example.invalid/hook","payload":{}}]');
set request.jwt.claim.role='service_role';
select public.emit_workspace_event('30000000-0000-0000-0000-000000000001','test.external','test','customer','30000000-0000-0000-0000-000000000005','{}',null,'test-worker-event');
SQL

for _ in $(seq 1 10); do
  psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='service_role'; select public.ingest_meta_lead('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000004','same-meta-lead','Concurrent Meta','same-meta@test.local');" >/dev/null &
done
wait
for _ in $(seq 1 10); do
  psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='authenticated'; set request.jwt.claim.sub='30000000-0000-0000-0000-000000000002'; select public.transition_deal_stage('30000000-0000-0000-0000-000000000006','won',null);" >/dev/null &
done
wait
for _ in $(seq 1 10); do
  psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='authenticated'; set request.jwt.claim.sub='30000000-0000-0000-0000-000000000002'; select public.register_invoice_payment('30000000-0000-0000-0000-000000000007',100,'test',now(),'same-payment','provider-payment','{}');" >/dev/null &
done
wait

psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='service_role'; select id from public.claim_workflow_steps('worker-a',1,120);" >/dev/null &
psql "$db_url" -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='service_role'; select id from public.claim_workflow_steps('worker-b',1,120);" >/dev/null &
wait

psql "$db_url" -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if (select count(*) from public.customers where company_id='30000000-0000-0000-0000-000000000001' and normalized_email='same-meta@test.local')<>1 then raise exception 'duplicate Meta contact'; end if;
  if (select count(*) from public.workspace_events where company_id='30000000-0000-0000-0000-000000000001' and idempotency_key='meta:lead:same-meta-lead')<>1 then raise exception 'duplicate Meta event'; end if;
  if (select count(*) from public.workspace_events where company_id='30000000-0000-0000-0000-000000000001' and type='deal.won' and entity_id='30000000-0000-0000-0000-000000000006')<>1 then raise exception 'duplicate deal.won'; end if;
  if (select count(*) from public.tasks where deal_id='30000000-0000-0000-0000-000000000006')<>1 then raise exception 'duplicate onboarding task'; end if;
  if (select count(*) from public.payments where company_id='30000000-0000-0000-0000-000000000001' and idempotency_key='same-payment')<>1 then raise exception 'duplicate payment'; end if;
  if (select count(*) from public.workflow_step_runs where workflow_run_id in (select id from public.workflow_runs where workflow_id='30000000-0000-0000-0000-000000000008') and status='running' and attempt_count=1)<>1 then raise exception 'workflow step was double-claimed'; end if;
end $$;
SQL

# Flexii phone verification: ten simultaneous redemptions of the same correct
# code must verify exactly once (row lock in redeem_phone_verification_code).
psql "$db_url" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.companies(id,name) values('31000000-0000-0000-0000-000000000001','Verification race Co');
insert into auth.users(id,email) values('31000000-0000-0000-0000-000000000002','verify-race@test.local');
update public.profiles set company_id='31000000-0000-0000-0000-000000000001' where user_id='31000000-0000-0000-0000-000000000002';
insert into public.user_roles(user_id,role,company_id) values('31000000-0000-0000-0000-000000000002','employee','31000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.phone_devices(id,company_id,user_id,display_name,platform,device_token_hash,status,last_heartbeat_at)
values('31000000-0000-0000-0000-000000000003','31000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','Race phone','android',repeat('9',64),'online',now());
insert into public.phone_number_verifications(id,company_id,user_id,device_id,phone_e164,reference,status,request_expires_at,code_hash,code_expires_at,codes_issued)
values('31000000-0000-0000-0000-000000000004','31000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000003',
  '+4520304050','AAD-RACE','callback_in_progress',now()+interval '15 minutes',repeat('c',64),now()+interval '10 minutes',1);
SQL
race_dir="$(mktemp -d)"
for n in $(seq 1 10); do
  psql "$db_url" -At -v ON_ERROR_STOP=1 -c "set request.jwt.claim.role='service_role'; select public.redeem_phone_verification_code('31000000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000004',repeat('c',64),null)->>'result';" > "$race_dir/$n" &
done
wait
verified_count="$(cat "$race_dir"/* | grep -c '^verified$' || true)"
if [ "$verified_count" != "1" ]; then
  echo "phone verification code redeemed $verified_count times concurrently"; cat "$race_dir"/*; exit 1
fi
psql "$db_url" -v ON_ERROR_STOP=1 -c "do \$\$ begin if (select status from public.phone_number_verifications where id='31000000-0000-0000-0000-000000000004')<>'verified' then raise exception 'race left wrong status'; end if; end \$\$;"
