begin;

alter table public.users
  add column if not exists account_access text not null default 'active'
    check (account_access in ('active', 'pending', 'suspended')),
  add column if not exists access_version uuid;

alter table public.sessions
  add column if not exists access_version uuid;

notify pgrst, 'reload schema';
commit;
