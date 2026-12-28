-- The invoice page uploads logos and invoice PDFs, but no migration created a
-- place for them, so on a new project both uploads failed. Logos are public;
-- invoice PDFs are private and shared with signed, expiring links.
--
-- Rollback: drop the policies below and delete the two buckets (only if empty).

-- An existing bucket keeps its visibility.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-logos', 'company-logos', true, 2097152, array['image/png','image/jpeg','image/webp','image/gif','image/svg+xml'])
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoice-documents', 'invoice-documents', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "Company members write own logo" on storage.objects;
create policy "Company members write own logo" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'company-logos' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text
    and public.is_company_admin(auth.uid()));
drop policy if exists "Company members read own logo" on storage.objects;
create policy "Company members read own logo" on storage.objects
  for select to authenticated using (
    bucket_id = 'company-logos' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text);
drop policy if exists "Company members replace own logo" on storage.objects;
create policy "Company members replace own logo" on storage.objects
  for update to authenticated using (
    bucket_id = 'company-logos' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text
    and public.is_company_admin(auth.uid()));

drop policy if exists "Company members upload invoice documents" on storage.objects;
create policy "Company members upload invoice documents" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'invoice-documents' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text
    and not public.is_readonly(auth.uid()));
drop policy if exists "Company members read invoice documents" on storage.objects;
create policy "Company members read invoice documents" on storage.objects
  for select to authenticated using (
    bucket_id = 'invoice-documents' and (storage.foldername(name))[1] = public.get_user_company_id(auth.uid())::text);
