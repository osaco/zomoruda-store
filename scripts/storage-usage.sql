-- Read-only estimates for one project. Provider billing also includes other projects in the organization.
with usage(metric, used_bytes, budget_bytes) as (
  select 'database', pg_database_size(current_database()), 500000000::bigint
  union all select 'storage objects', coalesce(sum((metadata->>'size')::bigint),0)::bigint, 1000000000::bigint from storage.objects
)
select metric, used_bytes, budget_bytes, round(used_bytes * 100.0 / budget_bytes,1) as pct,
       case when used_bytes >= budget_bytes * 0.8 then 'ALERT' else 'OK' end as state
from usage;
