-- DATA-5: one reservation per invoice and accounting system, so a second click
-- or a retry cannot create a second invoice in e-conomic or Dinero.
-- Written only by the sync edge functions (service role).
--
-- Rollback: redeploy the previous economic-sync and dinero-sync, then
-- drop table public.accounting_invoice_pushes.

create table public.accounting_invoice_pushes (
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  provider text not null check (provider in ('economic', 'dinero')),
  company_id uuid not null references public.companies(id) on delete cascade,
  state text not null default 'sending' check (state in ('sending', 'done')),
  external_ref text,
  created_at timestamptz not null default now(),
  primary key (invoice_id, provider)
);
alter table public.accounting_invoice_pushes enable row level security;
revoke all on public.accounting_invoice_pushes from public, anon, authenticated;
grant all on public.accounting_invoice_pushes to service_role;
