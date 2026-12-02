-- Read-only estimates for one project. Provider billing also includes other projects in the organization.
with usage(metric, used_bytes, budget_bytes) as (
  select 'database', pg_database_size(current_database()), 500000000::bigint
  union all select 'storage objects', coalesce(sum((metadata->>'size')::bigint),0)::bigint, 1000000000::bigint from storage.objects
)
select metric, used_bytes, budget_bytes, round(used_bytes * 100.0 / budget_bytes,1) as pct,
       case when used_bytes >= budget_bytes * 0.95 then '95%'
            when used_bytes >= budget_bytes * 0.85 then '85%'
            when used_bytes >= budget_bytes * 0.70 then '70%' else 'OK' end as state
from usage;

select count(*) filter (where created_at < now() - interval '2 days' and inventory_state = 'held'
    and status in ('new','confirmed') and collected_at is null) as overdue_unpaid_holds
from public.orders;

select count(*) as active_low_stock_products
from public.products where is_active and availability <> 'made_to_order' and available_qty <= 3;
