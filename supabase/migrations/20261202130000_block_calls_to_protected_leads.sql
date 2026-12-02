-- The server refuses to start a call to a lead the CRM marks as
-- reklamebeskyttet, and to a number that belongs to such a lead in the same
-- company. Lead Generation sets the tag on import when CVR says the company
-- is protected, and users can set it themselves.
--
-- This covers calls started through the paired phone. It cannot stop a
-- number typed on a phone by hand or a tel: link, and a user who removes the
-- tag removes the block.

create or replace function public.create_phone_call_command(
  p_device_id uuid,
  p_phone_number text,
  p_lead_id uuid default null,
  p_display_name text default null,
  p_idempotency_key text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid := public.get_user_company_id(auth.uid());
  v_device public.phone_devices%rowtype;
  v_command public.phone_call_commands%rowtype;
  v_phone text := public.normalize_phone_number(p_phone_number);
  v_key text := coalesce(nullif(trim(p_idempotency_key), ''), gen_random_uuid()::text);
  v_requires_confirmation boolean;
begin
  if auth.uid() is null or v_company_id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if v_phone is null then raise exception 'A valid phone number is required' using errcode = '22023'; end if;
  select * into v_device from public.phone_devices
  where id = p_device_id and company_id = v_company_id and user_id = auth.uid() and status = 'online'
    and last_heartbeat_at > now() - interval '75 seconds' and revoked_at is null;
  if not found then raise exception 'Phone is not online and verified nearby' using errcode = '55000'; end if;
  if p_lead_id is not null and not exists (
    select 1 from public.customers where id = p_lead_id and company_id = v_company_id and record_type = 'lead'
  ) then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if exists (
    select 1 from public.customers
    where company_id = v_company_id
      and 'reklamebeskyttet' = any(coalesce(tags, '{}'))
      and (id = p_lead_id or normalized_phone = v_phone)
  ) then
    raise exception 'Firmaet er reklamebeskyttet. Opkaldet er spærret.' using errcode = '42501';
  end if;

  v_requires_confirmation := v_device.platform = 'ios'
    or coalesce((v_device.capabilities->>'direct_carrier_call')::boolean, false) = false;
  insert into public.phone_call_commands (
    company_id, user_id, device_id, lead_id, idempotency_key, phone_number,
    normalized_phone, display_name, requires_confirmation, metadata
  ) values (
    v_company_id, auth.uid(), p_device_id, p_lead_id, v_key, p_phone_number,
    v_phone, p_display_name, v_requires_confirmation, coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (company_id, idempotency_key) do update
    set updated_at = public.phone_call_commands.updated_at
  returning * into v_command;
  return jsonb_build_object(
    'command_id', v_command.id, 'status', v_command.status,
    'requires_confirmation', v_command.requires_confirmation,
    'expires_at', v_command.expires_at
  );
end;
$$;

revoke all on function public.create_phone_call_command(uuid, text, uuid, text, text, jsonb) from public;
grant execute on function public.create_phone_call_command(uuid, text, uuid, text, text, jsonb) to authenticated;
