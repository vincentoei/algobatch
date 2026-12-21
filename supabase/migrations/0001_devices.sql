begin;
create schema activation;
revoke all on schema activation from public, anon, authenticated;

create table activation.devices (
  id uuid primary key default gen_random_uuid(),
  organization text not null check (length(organization) between 1 and 200 and organization = btrim(organization)),
  code_hash bytea unique,
  token_hash bytea unique,
  check ((code_hash is null) <> (token_hash is null))
);
alter table activation.devices enable row level security;
revoke all on activation.devices from public, anon, authenticated;

-- Maintainer operations run as the migration owner in the SQL editor.
create function activation.issue(org text) returns table(device_id uuid, code text)
language plpgsql set search_path = '' as $$
begin
  code := gen_random_uuid()::text;
  insert into activation.devices(organization, code_hash)
    values (org, sha256(convert_to(code, 'UTF8'))) returning id into device_id;
  return next;
end;
$$;

create function activation.revoke_device(device_id uuid) returns void
language sql set search_path = '' as $$
  delete from activation.devices where id = device_id;
$$;

-- The competing UPDATE rechecks the predicate after the row lock is released.
create function public.redeem_device(org text, code text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := gen_random_uuid()::text || gen_random_uuid()::text;
begin
  update activation.devices set code_hash = null, token_hash = sha256(convert_to(token, 'UTF8'))
    where organization = org and code_hash = sha256(convert_to(code, 'UTF8'));
  if found then return token; end if;
  return null;
end;
$$;

create function public.device_allowed(org text, token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from activation.devices
    where organization = org and token_hash = sha256(convert_to(token, 'UTF8')));
$$;

revoke execute on all functions in schema activation from public, anon, authenticated;
revoke execute on function public.redeem_device(text,text), public.device_allowed(text,text) from public, anon, authenticated;
grant execute on function public.redeem_device(text,text), public.device_allowed(text,text) to anon;
commit;
