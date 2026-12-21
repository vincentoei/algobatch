begin;
-- Old desktops call the original RPCs before connecting and before creating.
-- A missing RPC stops them without treating the credential as revoked.
alter function public.redeem_device(text,text) rename to redeem_coordinated_device;
alter function public.device_allowed(text,text) rename to coordinated_device_allowed;

-- A maintainer can check the deployed contract through the same Data API
-- as the desktop. No activation code, device credential or Run is needed.
create function public.coordination_ready() returns boolean
language sql stable security definer set search_path = '' as $$
  select (
    to_regclass('activation.reservations') is not null
    and to_regprocedure('activation.resolve_run(text,uuid)') is not null
    and to_regprocedure('public.device_allowed(text,text)') is null
    and to_regprocedure('public.redeem_device(text,text)') is null
    and has_function_privilege('anon', to_regprocedure('public.coordinated_device_allowed(text,text)'), 'execute')
    and has_function_privilege('anon', to_regprocedure('public.redeem_coordinated_device(text,text)'), 'execute')
    and has_function_privilege('anon', to_regprocedure('public.coordinate(text,text,uuid,text,text,text[])'), 'execute')
    and not has_schema_privilege('anon', 'activation', 'usage')
    and not has_schema_privilege('authenticated', 'activation', 'usage')
  ) is true;
$$;
revoke execute on function public.coordination_ready() from public, anon, authenticated;
grant execute on function public.coordination_ready() to anon;

do $$
begin
  if not public.coordination_ready() then
    raise exception 'Run coordination is not ready. Check migrations 0001 and 0002 and Data API grants.';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
