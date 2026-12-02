begin;
do $$
declare i integer;
begin
  if has_function_privilege('anon', 'public.reserve_cart_upload(text,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.submit_checkout(text,jsonb,text,text,date,uuid)', 'execute')
    or has_function_privilege('anon', 'public.prune_temporary_counters()', 'execute') then
    raise exception 'Public role can invoke privileged procedure';
  end if;
  for i in 1..12 loop
    if not public.reserve_cart_upload(repeat('a',43),1) then raise exception 'Early refusal'; end if;
  end loop;
  if public.reserve_cart_upload(repeat('a',43),1) then raise exception 'File cap missing'; end if;
  for i in 1..4 loop
    if not public.reserve_cart_upload(repeat('b',43),4194304) then raise exception 'Early byte refusal'; end if;
  end loop;
  if public.reserve_cart_upload(repeat('b',43),1) then raise exception 'Byte cap missing'; end if;
  update private.upload_budgets set since=now()-interval '4 days' where subject=repeat('a',43);
  perform public.prune_temporary_counters();
  if not public.reserve_cart_upload(repeat('a',43),1) then raise exception 'Expired quota persisted'; end if;
end $$;
rollback;
