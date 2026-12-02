-- Flexii phone-number verification contracts, SMS gateway model
-- (20261202120000_flexii_phone_number_verification.sql).
-- Every fixture is created inside the transaction and rolled back.

begin;
select plan(1);

insert into public.companies(id, name) values
  ('83000000-0000-0000-0000-000000000001', 'Verification Co A'),
  ('83000000-0000-0000-0000-000000000002', 'Verification Co B');
insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-00000000000a', 'seller-a@verify.test'),
  ('83000000-0000-0000-0000-00000000000b', 'admin-a@verify.test'),
  ('83000000-0000-0000-0000-00000000000c', 'seller-b@verify.test'),
  ('83000000-0000-0000-0000-00000000000d', 'operator@verify.test'),
  ('83000000-0000-0000-0000-00000000000e', 'readonly-a@verify.test'),
  ('83000000-0000-0000-0000-00000000000f', 'admin-b@verify.test');
update public.profiles set company_id = '83000000-0000-0000-0000-000000000001'
where user_id in ('83000000-0000-0000-0000-00000000000a', '83000000-0000-0000-0000-00000000000b', '83000000-0000-0000-0000-00000000000e');
update public.profiles set company_id = '83000000-0000-0000-0000-000000000002'
where user_id in ('83000000-0000-0000-0000-00000000000c', '83000000-0000-0000-0000-00000000000f');
delete from public.user_roles where user_id in (
  '83000000-0000-0000-0000-00000000000a', '83000000-0000-0000-0000-00000000000b', '83000000-0000-0000-0000-00000000000c',
  '83000000-0000-0000-0000-00000000000d', '83000000-0000-0000-0000-00000000000e', '83000000-0000-0000-0000-00000000000f');
insert into public.user_roles(user_id, role, company_id) values
  ('83000000-0000-0000-0000-00000000000a', 'employee', '83000000-0000-0000-0000-000000000001'),
  ('83000000-0000-0000-0000-00000000000b', 'company_admin', '83000000-0000-0000-0000-000000000001'),
  ('83000000-0000-0000-0000-00000000000c', 'employee', '83000000-0000-0000-0000-000000000002'),
  ('83000000-0000-0000-0000-00000000000d', 'system_admin', null),
  ('83000000-0000-0000-0000-00000000000e', 'readonly', '83000000-0000-0000-0000-000000000001'),
  ('83000000-0000-0000-0000-00000000000f', 'company_admin', '83000000-0000-0000-0000-000000000002');
insert into public.phone_verification_operators(user_id, note) values ('83000000-0000-0000-0000-00000000000d', 'test operator');
delete from public.phone_verification_settings;
delete from public.sms_gateway_devices;

insert into public.phone_devices(id, company_id, user_id, display_name, platform, device_token_hash, status, last_heartbeat_at, last_seen_at) values
  ('83000000-0000-0000-0000-0000000000d1', '83000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-00000000000a', 'Seller A phone', 'android', repeat('1', 64), 'online', now(), now()),
  ('83000000-0000-0000-0000-0000000000d2', '83000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-00000000000a', 'Seller A second phone', 'ios', repeat('2', 64), 'online', now(), now()),
  ('83000000-0000-0000-0000-0000000000d3', '83000000-0000-0000-0000-000000000002', '83000000-0000-0000-0000-00000000000c', 'Seller B phone', 'android', repeat('3', 64), 'online', now(), now());
insert into public.customers(id, company_id, created_by, name, email, phone, record_type) values
  ('83000000-0000-0000-0000-0000000000c1', '83000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-00000000000a', 'Lead A', 'lead-a@verify.test', '+45 70 10 20 30', 'lead'),
  ('83000000-0000-0000-0000-0000000000c2', '83000000-0000-0000-0000-000000000002', '83000000-0000-0000-0000-00000000000c', 'Lead B', 'lead-b@verify.test', '70102031', 'lead');

create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;
create function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
end $$;

do $$
declare
  c_seller constant uuid := '83000000-0000-0000-0000-00000000000a';
  c_admin constant uuid := '83000000-0000-0000-0000-00000000000b';
  c_other_seller constant uuid := '83000000-0000-0000-0000-00000000000c';
  c_operator constant uuid := '83000000-0000-0000-0000-00000000000d';
  c_readonly constant uuid := '83000000-0000-0000-0000-00000000000e';
  c_other_admin constant uuid := '83000000-0000-0000-0000-00000000000f';
  c_device constant uuid := '83000000-0000-0000-0000-0000000000d1';
  c_device_2 constant uuid := '83000000-0000-0000-0000-0000000000d2';
  c_lead constant uuid := '83000000-0000-0000-0000-0000000000c1';
  c_other_lead constant uuid := '83000000-0000-0000-0000-0000000000c2';
  c_good_hash constant text := repeat('a', 64);
  c_bad_hash constant text := repeat('b', 64);
  c_token_hash constant text := repeat('e', 64);
  v jsonb;
  v_request_id uuid;
  v_command_id uuid;
  v_command_2 uuid;
  v_message_id uuid;
  v_pairing_code text;
  v_failed boolean;
  v_user uuid;
begin
  -- Missing configuration is reported, never invented.
  perform pg_temp.as_user(c_seller);
  v := public.get_phone_verification_status(c_device);
  if (v->>'configured')::boolean is not false or v->>'verification_line' is not null or (v->>'gateway_online')::boolean then
    raise exception 'unconfigured line/gateway must be reported as missing: %', v;
  end if;
  perform pg_temp.as_service();
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_seller, null, c_device, '20304050', c_good_hash, 'x', 'y');
    raise exception 'request without configured line must fail';
  exception when others then
    if sqlerrm <> 'verification_line_not_configured' then raise; end if;
  end;

  -- Only an operator may configure the line and pair a gateway.
  perform pg_temp.as_user(c_seller);
  begin
    perform public.set_phone_verification_line('+4511223344');
    raise exception 'seller configured the verification line';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_sms_gateway_pairing();
    raise exception 'seller created a gateway pairing';
  exception when insufficient_privilege then null;
  end;
  delete from public.phone_verification_operators where user_id = c_operator;
  perform pg_temp.as_user(c_operator);
  begin
    perform public.create_sms_gateway_pairing();
    raise exception 'unlisted system_admin created a gateway pairing';
  exception when insufficient_privilege then null;
  end;
  insert into public.phone_verification_operators(user_id) values (c_operator);
  perform public.set_phone_verification_line('11 22 33 44', 'Flexii');

  -- Gateway offline: no codes can be queued.
  perform pg_temp.as_service();
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_seller, null, c_device, '20304050', c_good_hash, 'x', 'y');
    raise exception 'request queued without an online gateway';
  exception when others then
    if sqlerrm <> 'sms_gateway_offline' then raise; end if;
  end;

  -- Pair the gateway with a one-time code; the code cannot be reused.
  perform pg_temp.as_user(c_operator);
  v_pairing_code := public.create_sms_gateway_pairing()->>'pairing_code';
  if v_pairing_code !~ '^[A-Z2-9]{10}$' then raise exception 'bad pairing code %', v_pairing_code; end if;
  perform pg_temp.as_service();
  perform public.claim_sms_gateway(encode(extensions.digest(v_pairing_code, 'sha256'), 'hex'), c_token_hash, 'Flexii Android', '1.0');
  begin
    perform public.claim_sms_gateway(encode(extensions.digest(v_pairing_code, 'sha256'), 'hex'), repeat('f', 64), 'Second', '1.0');
    raise exception 'pairing code was reusable';
  exception when others then
    if sqlerrm <> 'pairing_invalid' then raise; end if;
  end;
  if public.sms_gateway_claim_messages(repeat('0', 64), null, 5) is not null then
    raise exception 'unknown gateway token was accepted';
  end if;

  -- Seller starts; the number is normalized and one encrypted SMS is queued.
  v_request_id := gen_random_uuid();
  v := public.start_phone_verification(v_request_id, c_seller, null, c_device, '20 30 40 50', c_good_hash, 'cipher', 'iv');
  if v->'request'->>'phone_e164' <> '+4520304050' or v->'request'->>'status' <> 'pending'
    or v->'request'->>'reference' !~ '^AAD-[A-Z0-9]{4}$' or (v->'request'->>'id')::uuid <> v_request_id then
    raise exception 'unexpected request payload: %', v;
  end if;
  if (select count(*) from public.phone_verification_sms_outbox where verification_id = v_request_id and status = 'queued') <> 1 then
    raise exception 'start did not queue exactly one SMS';
  end if;

  -- Not the verification line itself, not readonly, not another tenant's device.
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_seller, null, c_device, '+4511223344', c_good_hash, 'x', 'y');
    raise exception 'verification line accepted as seller number';
  exception when others then
    if sqlerrm <> 'invalid_phone_number' then raise; end if;
  end;
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_readonly, null, c_device, '20304050', c_good_hash, 'x', 'y');
    raise exception 'readonly member started a verification';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_other_seller, null, c_device, '20304050', c_good_hash, 'x', 'y');
    raise exception 'foreign seller used another tenant device';
  exception when others then
    if sqlerrm <> 'device_not_paired' then raise; end if;
  end;

  -- Service-role RPCs are not callable by signed-in users.
  perform pg_temp.as_user(c_seller);
  begin
    perform public.start_phone_verification(gen_random_uuid(), c_seller, null, c_device, '20304050', c_good_hash, 'x', 'y');
    raise exception 'start_phone_verification callable without service role';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
    raise exception 'redeem callable without service role';
  exception when insufficient_privilege then null;
  end;

  -- No direct table access for signed-in users.
  begin
    execute 'set local role authenticated';
    perform 1 from public.phone_number_verifications limit 1;
    raise exception 'authenticated role can read phone_number_verifications directly';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'set local role authenticated';
    perform 1 from public.phone_verification_sms_outbox limit 1;
    raise exception 'authenticated role can read the SMS outbox directly';
  exception when insufficient_privilege then null;
  end;

  -- Unverified sellers cannot create CRM calls (direct backend call).
  begin
    perform public.create_phone_call_command(c_device, '70102030', c_lead, null, 'unverified-call', '{}'::jsonb);
    raise exception 'unverified seller created a sales call';
  exception when insufficient_privilege then
    if sqlerrm <> 'phone_verification_required' then raise; end if;
  end;
  begin
    perform public.authorize_direct_lead_call(c_lead);
    raise exception 'unverified seller authorized a direct call';
  exception when insufficient_privilege then null;
  end;

  -- Operator monitoring is operator-only and shows only masked numbers.
  foreach v_user in array array[c_seller, c_admin, c_other_admin]::uuid[] loop
    perform pg_temp.as_user(v_user);
    begin
      perform public.list_phone_verification_activity();
      raise exception 'non-operator % read verification activity', v_user;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform pg_temp.as_user(c_operator);
  v := public.list_phone_verification_activity();
  if v::text like '%+4520304050%' or jsonb_array_length(v->'gateways') <> 1 then
    raise exception 'operator activity leaked a full number or missed the gateway: %', v;
  end if;

  -- The gateway receives the SMS once and reports it sent; ciphertext is wiped.
  perform pg_temp.as_service();
  v := public.sms_gateway_claim_messages(c_token_hash, '1.0', 5);
  if jsonb_array_length(v->'messages') <> 1 or v->'messages'->0->>'to' <> '+4520304050' or v->'messages'->0->>'ciphertext' <> 'cipher' then
    raise exception 'gateway did not receive the queued SMS: %', v;
  end if;
  v_message_id := (v->'messages'->0->>'id')::uuid;
  if jsonb_array_length(public.sms_gateway_claim_messages(c_token_hash, '1.0', 5)->'messages') <> 0 then
    raise exception 'an SMS being sent was handed out twice';
  end if;
  if not public.sms_gateway_report(c_token_hash, v_message_id, 'sent', null) then raise exception 'report rejected'; end if;
  if (select body_ciphertext from public.phone_verification_sms_outbox where id = v_message_id) is not null then
    raise exception 'sent SMS ciphertext was kept';
  end if;
  if public.sms_gateway_report(repeat('0', 64), v_message_id, 'sent', null) then raise exception 'unknown gateway reported'; end if;

  -- Wrong code, wrong user, then correct code once.
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, null);
  if v->>'result' <> 'invalid' or (v->>'attempts_left')::int <> 4 then raise exception 'wrong code: %', v; end if;
  v := public.redeem_phone_verification_code(c_other_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'not_found' then raise exception 'another user redeemed the code: %', v; end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'verified' then raise exception 'correct code was rejected: %', v; end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'not_open' then raise exception 'code was reusable: %', v; end if;

  -- Verified seller: number comes from the lead row, double click reuses the command.
  perform pg_temp.as_user(c_seller);
  v := public.create_phone_call_command(c_device, '+4599999999', c_lead, null, 'lead-click-1', '{}'::jsonb);
  v_command_id := (v->>'command_id')::uuid;
  if (select normalized_phone from public.phone_call_commands where id = v_command_id) <> '+4570102030' then
    raise exception 'client-supplied number was dialed instead of the lead number';
  end if;
  v := public.create_phone_call_command(c_device, '+4570102030', c_lead, null, 'lead-click-2', '{}'::jsonb);
  if (v->>'command_id')::uuid <> v_command_id or (v->>'reused')::boolean is not true then
    raise exception 'double click created two call commands: %', v;
  end if;
  begin
    perform public.create_phone_call_command(c_device, '70102031', c_other_lead, null, 'foreign-lead', '{}'::jsonb);
    raise exception 'seller called another tenant lead';
  exception when no_data_found then null;
  end;

  -- Phone change requires new verification.
  begin
    perform public.create_phone_call_command(c_device_2, '70102030', c_lead, null, 'second-device', '{}'::jsonb);
    raise exception 'unverified second device received a sales call';
  exception when insufficient_privilege then null;
  end;

  -- Offline phone.
  update public.phone_devices set last_heartbeat_at = now() - interval '5 minutes' where id = c_device;
  begin
    perform public.create_phone_call_command(c_device, '70102030', c_lead, null, 'offline', '{}'::jsonb);
    raise exception 'command created for an offline phone';
  exception when others then
    if sqlerrm <> 'phone_offline' then raise; end if;
  end;
  update public.phone_devices set last_heartbeat_at = now() where id = c_device;

  perform pg_temp.as_service();
  if not public.phone_command_is_authorized(v_command_id) then raise exception 'valid command was not authorized'; end if;

  -- Other company's admin cannot revoke; own admin can, and pending commands die.
  perform pg_temp.as_user(c_other_admin);
  if public.revoke_phone_number_verification(v_request_id) then raise exception 'foreign admin revoked a verification'; end if;
  perform pg_temp.as_user(c_admin);
  if jsonb_array_length(public.list_company_phone_verifications()) < 1 then raise exception 'admin cannot list own sellers'; end if;
  if not public.revoke_phone_number_verification(v_request_id) then raise exception 'admin could not revoke'; end if;
  perform pg_temp.as_service();
  if public.phone_command_is_authorized(v_command_id) then raise exception 'revoked verification still authorizes a command'; end if;
  if (select status from public.phone_call_commands where id = v_command_id) <> 'cancelled' then
    raise exception 'queued command survived revocation';
  end if;
  perform pg_temp.as_user(c_seller);
  begin
    perform public.create_phone_call_command(c_device, '70102030', c_lead, null, 'after-revoke', '{}'::jsonb);
    raise exception 'revoked seller created a call';
  exception when insufficient_privilege then null;
  end;

  -- Expired code, resend throttling, then lockout after five wrong codes.
  perform pg_temp.as_service();
  v_request_id := gen_random_uuid();
  perform public.start_phone_verification(v_request_id, c_seller, 'session-1', c_device, '20304050', c_good_hash, 'cipher', 'iv');
  begin
    perform public.resend_phone_verification_code(v_request_id, c_seller, 'session-1', c_good_hash, 'cipher', 'iv');
    raise exception 'resend allowed immediately';
  exception when program_limit_exceeded then null;
  end;
  begin
    perform public.resend_phone_verification_code(v_request_id, c_seller, 'session-2', c_good_hash, 'cipher', 'iv');
    raise exception 'resend from another session';
  exception when no_data_found then null;
  end;
  update public.phone_number_verifications set code_expires_at = now() - interval '1 second', last_code_sent_at = now() - interval '2 minutes' where id = v_request_id;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, 'session-1');
  if v->>'result' <> 'expired' then raise exception 'expired code accepted: %', v; end if;
  perform public.resend_phone_verification_code(v_request_id, c_seller, 'session-1', c_good_hash, 'cipher', 'iv');
  if (select count(*) from public.phone_verification_sms_outbox where verification_id = v_request_id and status = 'queued') <> 1 then
    raise exception 'resend did not replace the queued SMS';
  end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, 'session-2');
  if v->>'result' <> 'wrong_session' then raise exception 'other session redeemed the code: %', v; end if;
  for i in 1..4 loop
    v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, 'session-1');
  end loop;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, 'session-1');
  if v->>'result' <> 'locked' then raise exception 'five wrong codes did not lock: %', v; end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, 'session-1');
  if v->>'result' <> 'not_open' then raise exception 'locked request still redeemable: %', v; end if;
  if exists (select 1 from public.phone_verification_sms_outbox where verification_id = v_request_id and status in ('queued', 'sending')) then
    raise exception 'locked request kept a queued SMS';
  end if;

  -- Membership removal invalidates verification and calling.
  v_request_id := gen_random_uuid();
  perform public.start_phone_verification(v_request_id, c_seller, null, c_device, '20304050', c_good_hash, 'cipher', 'iv');
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'verified' then raise exception 're-verification failed: %', v; end if;
  perform pg_temp.as_user(c_seller);
  v_command_2 := (public.create_phone_call_command(c_device, '70102030', c_lead, null, 'before-removal', '{}'::jsonb)->>'command_id')::uuid;
  update public.profiles set company_id = null where user_id = c_seller;
  perform pg_temp.as_service();
  if public.phone_command_is_authorized(v_command_2) then raise exception 'removed member command still authorized'; end if;
  perform pg_temp.as_user(c_seller);
  begin
    perform public.create_phone_call_command(c_device, '70102030', c_lead, null, 'after-removal', '{}'::jsonb);
    raise exception 'removed member created a call';
  exception when insufficient_privilege then null;
  end;
  update public.profiles set company_id = '83000000-0000-0000-0000-000000000001' where user_id = c_seller;

  -- Device revocation ends the verification.
  perform public.revoke_phone_device(c_device);
  if exists (select 1 from public.phone_number_verifications where device_id = c_device and status = 'verified') then
    raise exception 'device revocation left a verified binding';
  end if;

  -- Per-number throttling stops SMS flooding of one number.
  perform pg_temp.as_service();
  v_failed := false;
  begin
    for i in 1..6 loop
      perform public.start_phone_verification(gen_random_uuid(), c_seller, null, c_device_2, '20304050', c_good_hash, 'cipher', 'iv');
    end loop;
  exception when program_limit_exceeded then v_failed := true;
  end;
  if not v_failed then raise exception 'verification requests are not rate limited'; end if;

  -- A revoked gateway stops receiving messages.
  perform pg_temp.as_user(c_operator);
  perform public.revoke_sms_gateway((select id from public.sms_gateway_devices where token_hash = c_token_hash));
  perform pg_temp.as_service();
  if public.sms_gateway_claim_messages(c_token_hash, null, 5) is not null then raise exception 'revoked gateway still polls'; end if;
end;
$$;

select pass('phone number verification contracts hold');
select * from finish();
rollback;
