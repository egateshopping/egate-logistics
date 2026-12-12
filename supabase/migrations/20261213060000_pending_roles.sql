-- A role promised to an email before its account exists. It is applied once the account's email is confirmed,
-- so nobody can take the role by signing up with the address without access to its inbox.
create table if not exists public.pending_roles (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('admin', 'warehouse')),
  created_at timestamptz not null default now()
);
alter table public.pending_roles enable row level security;
drop policy if exists "Admins manage pending roles" on public.pending_roles;
create policy "Admins manage pending roles" on public.pending_roles
  for all using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

create or replace function public.apply_pending_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r text;
begin
  if new.email_confirmed_at is null or new.email is null then
    return new;
  end if;
  delete from public.pending_roles where email = lower(new.email) returning role into r;
  if r is not null then
    delete from public.user_roles where user_id = new.id and role::text in ('admin', 'warehouse', 'user');
    insert into public.user_roles (user_id, role) values (new.id, r::public.app_role);
  end if;
  return new;
end;
$$;

drop trigger if exists apply_pending_role on auth.users;
create trigger apply_pending_role after insert or update of email_confirmed_at on auth.users
  for each row execute function public.apply_pending_role();

-- the owner's admin account
insert into public.pending_roles (email, role) values ('egate.org@gmail.com', 'admin')
on conflict (email) do update set role = excluded.role;
