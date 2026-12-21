begin;
-- Deliberately independent of devices: revocation cannot prove a write failed.
create table activation.reservations (
  organization text not null,
  resource text not null,
  device_id uuid not null,
  run_id uuid not null,
  expires_at timestamptz not null,
  primary key (organization, resource)
);
create index on activation.reservations(run_id);
alter table activation.reservations enable row level security;
revoke all on activation.reservations from public, anon, authenticated;

create function public.coordinate(org text, token text, run uuid, action text, actor text, targets text[])
returns text language plpgsql security definer set search_path = '' as $$
declare
  laptop uuid;
  owner_key text;
  deadline timestamptz;
begin
  select id into laptop from activation.devices
    where organization = org and token_hash = sha256(convert_to(token, 'UTF8')) for share;
  if not found then return 'revoked'; end if;
  owner_key := coalesce('account:' || actor, 'device:' || laptop);
  if run is null or actor !~ '^[0-9a-f]{64}$' or targets is null or
    exists(select from unnest(targets) t where t is null or t !~ '^(module|assessment):[0-9a-f]{64}$')
    then return 'invalid'; end if;

  if action = 'reserve' and cardinality(targets) > 0 then
    -- Never attach fresh work to a previously fenced Run.
    perform pg_advisory_xact_lock(hashtextextended(run::text, 0));
    if exists(select from activation.reservations where run_id = run) then return 'stale'; end if;
    begin
      insert into activation.reservations
        select org, t, laptop, run, statement_timestamp() + interval '2 minutes'
        from unnest(array_append(targets, owner_key)) t order by t;
      return 'ok';
    exception when unique_violation then
      -- The entire insert rolled back, including any otherwise free keys.
      if exists(select from activation.reservations where organization = org
          and resource = any(array_append(targets, owner_key)) and expires_at <= clock_timestamp())
        then return 'stale'; end if;
      return 'busy';
    end;
  end if;
  select expires_at into deadline from activation.reservations
    where organization = org and resource = owner_key and device_id = laptop and run_id = run for update;
  if not found or deadline <= clock_timestamp() then return 'stale'; end if;
  if action = 'renew' then
    update activation.reservations set expires_at = statement_timestamp() + interval '2 minutes'
      where organization = org and device_id = laptop and run_id = run;
  elsif action = 'complete' and cardinality(targets) = 1 then
    delete from activation.reservations where organization = org and device_id = laptop
      and run_id = run and resource = targets[1];
    if not found then return 'stale'; end if;
  elsif action = 'finish' then
    -- Keep only uncertain creations for maintainer reconciliation.
    delete from activation.reservations where organization = org and device_id = laptop
      and run_id = run and not (resource = any(targets));
    update activation.reservations set expires_at = clock_timestamp()
      where organization = org and device_id = laptop and run_id = run;
  else return 'invalid';
  end if;
  return 'ok';
end;
$$;
revoke execute on function public.coordinate(text,text,uuid,text,text,text[]) from public, anon, authenticated;
grant execute on function public.coordinate(text,text,uuid,text,text,text[]) to anon;

-- Owner only, after checking every uncertain target against Algobash.
create function activation.resolve_run(org text, run uuid) returns boolean
language plpgsql set search_path = '' as $$
begin
  perform from activation.reservations where organization = org and run_id = run
    order by resource like 'account:%' or resource like 'device:%' desc for update;
  if not found or exists(select from activation.reservations
    where organization = org and run_id = run and expires_at > clock_timestamp())
    then return false; end if;
  delete from activation.reservations where organization = org and run_id = run;
  return true;
end;
$$;
revoke execute on function activation.resolve_run(text,uuid) from public, anon, authenticated;
commit;
