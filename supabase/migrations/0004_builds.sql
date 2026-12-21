begin;
create table activation.blocked_builds (version text primary key);

alter function public.coordinated_device_allowed(text,text) set schema activation;
revoke execute on function activation.coordinated_device_allowed(text,text) from anon;

create function public.coordinated_device_allowed(org text, token text, build text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when not activation.coordinated_device_allowed(org, token) then 'false'::jsonb
    when exists(select from activation.blocked_builds where version = build) then '"incompatible"'::jsonb
    else 'true'::jsonb
  end;
$$;

-- Pre-update clients send no build. Null stops them without deleting device.bin.
create function public.coordinated_device_allowed(org text, token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case public.coordinated_device_allowed(org, token, '0.1.0')
    when 'true'::jsonb then true when 'false'::jsonb then false end;
$$;

revoke execute on function public.coordinated_device_allowed(text,text),
  public.coordinated_device_allowed(text,text,text) from public, anon, authenticated;
grant execute on function public.coordinated_device_allowed(text,text),
  public.coordinated_device_allowed(text,text,text) to anon;
create function public.build_coordination_ready() returns boolean
language sql stable security definer set search_path = '' as $$
  select (public.coordination_ready()
    and to_regclass('activation.blocked_builds') is not null
    and has_function_privilege('anon', to_regprocedure('public.coordinated_device_allowed(text,text,text)'), 'execute')
  ) is true;
$$;
revoke execute on function public.build_coordination_ready() from public, anon, authenticated;
grant execute on function public.build_coordination_ready() to anon;
notify pgrst, 'reload schema';
commit;
