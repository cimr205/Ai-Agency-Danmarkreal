-- Flexii phone-number verification contracts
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
  v jsonb;
  v_request_id uuid;
  v_command_id uuid;
  v_command_2 uuid;
  v_verification_id uuid;
  v_failed boolean;
begin
  -- Missing configuration is reported, never invented.
  perform pg_temp.as_user(c_seller);
  v := public.get_phone_verification_status(c_device);
  if (v->>'configured')::boolean is not false or v->>'verification_line' is not null then
    raise exception 'unconfigured line must be reported as missing: %', v;
  end if;
  begin
    perform public.create_phone_verification_request(c_device, '20304050');
    raise exception 'request without configured line must fail';
  exception when others then
    if sqlerrm <> 'verification_line_not_configured' then raise; end if;
  end;

  -- Only an operator may configure the line.
  begin
    perform public.set_phone_verification_line('+4511223344');
    raise exception 'seller configured the verification line';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_user(c_operator);
  perform public.set_phone_verification_line('11 22 33 44', 'Flexii');

  -- Seller creates a request; the number is normalized to +45.
  perform pg_temp.as_user(c_seller);
  v := public.create_phone_verification_request(c_device, '20 30 40 50');
  v_request_id := (v->'request'->>'id')::uuid;
  if v->'request'->>'phone_e164' <> '+4520304050' or v->>'verification_line' <> '+4511223344'
    or v->'request'->>'reference' !~ '^AAD-[A-Z0-9]{4}$' or v->'request'->>'status' <> 'awaiting_call' then
    raise exception 'unexpected request payload: %', v;
  end if;

  -- Readonly members cannot start verification or calls.
  perform pg_temp.as_user(c_readonly);
  begin
    perform public.create_phone_verification_request(c_device, '20304050');
    raise exception 'readonly member started a verification';
  exception when insufficient_privilege then null;
  end;

  -- Another company's seller cannot use this company's device.
  perform pg_temp.as_user(c_other_seller);
  begin
    perform public.create_phone_verification_request(c_device, '20304050');
    raise exception 'foreign seller used another tenant device';
  exception when others then
    if sqlerrm <> 'device_not_paired' then raise; end if;
  end;

  -- No direct table access for signed-in users.
  perform pg_temp.as_user(c_seller);
  begin
    execute 'set local role authenticated';
    perform 1 from public.phone_number_verifications limit 1;
    raise exception 'authenticated role can read phone_number_verifications directly';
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

  -- "Ring til verificering" only dials the configured line.
  v := public.create_verification_call_command(v_request_id, 'verify-click-1');
  v_command_id := (v->>'command_id')::uuid;
  if (select normalized_phone from public.phone_call_commands where id = v_command_id) <> '+4511223344'
    or (select kind from public.phone_call_commands where id = v_command_id) <> 'verification_call' then
    raise exception 'verification call did not target the configured line';
  end if;
  if (public.create_verification_call_command(v_request_id, 'verify-click-2')->>'command_id')::uuid <> v_command_id then
    raise exception 'double click created a second verification call';
  end if;

  -- The queue is operator-only.
  foreach v_request_id in array array[c_seller, c_admin, c_other_admin]::uuid[] loop
    perform pg_temp.as_user(v_request_id);
    begin
      perform public.list_phone_verification_queue();
      raise exception 'non-operator % read the verification queue', v_request_id;
    exception when insufficient_privilege then null;
    end;
  end loop;
  -- A system_admin who is not listed as operator is refused too.
  delete from public.phone_verification_operators where user_id = c_operator;
  perform pg_temp.as_user(c_operator);
  begin
    perform public.list_phone_verification_queue();
    raise exception 'unlisted system_admin read the verification queue';
  exception when insufficient_privilege then null;
  end;
  insert into public.phone_verification_operators(user_id) values (c_operator);
  v := public.list_phone_verification_queue();
  select (r->>'id')::uuid into v_request_id from jsonb_array_elements(v->'requests') r
  where r->>'phone_e164' = '+4520304050';
  if v_request_id is null then raise exception 'operator queue is missing the request: %', v; end if;

  -- Operators cannot verify; only issue a code (service role, via edge function).
  perform pg_temp.as_user(c_operator);
  begin
    perform public.issue_phone_verification_code(c_operator, v_request_id, c_good_hash, 600);
    raise exception 'issue_phone_verification_code callable without service role';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_service();
  begin
    perform public.issue_phone_verification_code(c_seller, v_request_id, c_good_hash, 600);
    raise exception 'non-operator issued a code';
  exception when insufficient_privilege then null;
  end;
  v := public.issue_phone_verification_code(c_operator, v_request_id, c_good_hash, 600);
  if v->>'phone_e164' <> '+4520304050' then raise exception 'operator was not given the registered number'; end if;
  if (select status from public.phone_number_verifications where id = v_request_id) <> 'callback_in_progress' then
    raise exception 'issuing a code must not verify the seller';
  end if;

  -- Wrong code, wrong user, then correct code once.
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, null);
  if v->>'result' <> 'invalid' or (v->>'attempts_left')::int <> 4 then raise exception 'wrong code: %', v; end if;
  v := public.redeem_phone_verification_code(c_other_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'not_found' then raise exception 'another user redeemed the code: %', v; end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'verified' then raise exception 'correct code was rejected: %', v; end if;
  v_verification_id := v_request_id;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'not_open' then raise exception 'code was reusable: %', v; end if;
  if (select status from public.phone_call_commands where id = v_command_id) <> 'cancelled' then
    raise exception 'pending verification call was not closed after verification';
  end if;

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
  update public.phone_call_commands set status = 'expired' where id = v_command_id;
  begin
    perform public.create_phone_call_command(c_device, '70102030', c_lead, null, 'offline', '{}'::jsonb);
    raise exception 'command created for an offline phone';
  exception when others then
    if sqlerrm <> 'phone_offline' then raise; end if;
  end;
  update public.phone_devices set last_heartbeat_at = now() where id = c_device;
  v_command_id := (public.create_phone_call_command(c_device, '70102030', c_lead, null, 'online-again', '{}'::jsonb)->>'command_id')::uuid;

  perform pg_temp.as_service();
  if not public.phone_command_is_authorized(v_command_id) then raise exception 'valid command was not authorized'; end if;

  -- Other company's admin cannot revoke; own admin can, and pending commands die.
  perform pg_temp.as_user(c_other_admin);
  if public.revoke_phone_number_verification(v_verification_id) then raise exception 'foreign admin revoked a verification'; end if;
  perform pg_temp.as_user(c_admin);
  if jsonb_array_length(public.list_company_phone_verifications()) < 1 then raise exception 'admin cannot list own sellers'; end if;
  if not public.revoke_phone_number_verification(v_verification_id) then raise exception 'admin could not revoke'; end if;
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

  -- Expired code, then lockout after five wrong codes.
  delete from public.phone_number_verifications where user_id = c_seller and status <> 'verified';
  v := public.create_phone_verification_request(c_device, '20304050');
  v_request_id := (v->'request'->>'id')::uuid;
  perform pg_temp.as_service();
  perform public.issue_phone_verification_code(c_operator, v_request_id, c_good_hash, 600);
  update public.phone_number_verifications set code_expires_at = now() - interval '1 second' where id = v_request_id;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'expired' then raise exception 'expired code accepted: %', v; end if;
  perform public.issue_phone_verification_code(c_operator, v_request_id, c_good_hash, 600);
  for i in 1..4 loop
    v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, null);
  end loop;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_bad_hash, null);
  if v->>'result' <> 'locked' then raise exception 'five wrong codes did not lock: %', v; end if;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, null);
  if v->>'result' <> 'not_open' then raise exception 'locked request still redeemable: %', v; end if;

  -- Session binding: a request created in one login session cannot be redeemed from another.
  update public.phone_number_verifications set status = 'awaiting_call', session_id = 'session-1', code_hash = c_good_hash,
    code_expires_at = now() + interval '5 minutes', code_attempts = 0 where id = v_request_id;
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, 'session-2');
  if v->>'result' <> 'wrong_session' then raise exception 'other session redeemed the code: %', v; end if;

  -- Membership removal invalidates verification and calling.
  v := public.redeem_phone_verification_code(c_seller, v_request_id, c_good_hash, 'session-1');
  if v->>'result' <> 'verified' then raise exception 'session-bound redemption failed: %', v; end if;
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

  -- Request throttling.
  v_failed := false;
  begin
    for i in 1..5 loop
      perform public.create_phone_verification_request(c_device_2, '20304050');
    end loop;
  exception when program_limit_exceeded then v_failed := true;
  end;
  if not v_failed then raise exception 'verification requests are not rate limited'; end if;
end;
$$;

select pass('phone number verification contracts hold');
select * from finish();
rollback;
