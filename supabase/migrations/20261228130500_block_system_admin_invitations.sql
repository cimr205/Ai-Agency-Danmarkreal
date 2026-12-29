-- A company admin could make any email a system_admin, a role that is global
-- across all tenants: create_invitation() accepts every app_role, the
-- invitations RLS policy lets the admin write rows directly, and
-- accept_invitation() copies the role into user_roles as SECURITY DEFINER,
-- past the RLS rule that keeps admins from granting system_admin.
--
-- The table constraint covers all three paths. system_admin is only granted by
-- the platform operator directly in the database.

update public.invitations set status = 'revoked' where role = 'system_admin' and status = 'pending';

-- NOT VALID keeps accepted history rows; new and updated rows are still checked,
-- so an old system_admin invitation can never be accepted or reopened.
alter table public.invitations drop constraint if exists invitations_no_system_admin;
alter table public.invitations
  add constraint invitations_no_system_admin check (role <> 'system_admin') not valid;
