do $$
declare
  role_name name;
begin
  foreach role_name in array array['anon','authenticated'] loop
    if not has_table_privilege(role_name, 'public.products', 'SELECT') then
      raise exception 'Catalog read lost for %', role_name;
    end if;
    if has_column_privilege(role_name, 'public.products', 'price', 'UPDATE')
      or has_column_privilege(role_name, 'public.products', 'stock_qty', 'UPDATE')
      or has_table_privilege(role_name, 'public.coupons', 'UPDATE')
      or has_table_privilege(role_name, 'public.orders', 'SELECT')
      or has_table_privilege(role_name, 'public.customers', 'SELECT')
      or has_function_privilege(role_name, 'public.submit_checkout(text,jsonb,text,text,date,uuid)', 'EXECUTE') then
      raise exception 'Unexpected browser-side access for %', role_name;
    end if;
  end loop;
end $$;
