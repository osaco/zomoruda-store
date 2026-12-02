create function public.upcoming_customer_occasions(
  p_page integer default 1, p_page_size integer default 12, p_at timestamptz default now()
) returns jsonb language sql stable set search_path='' as $$
  with bounds as (
    select (p_at at time zone 'Asia/Gaza')::date as today,
      greatest(1,coalesce(p_page,1)) as wanted,
      greatest(1,least(coalesce(p_page_size,12),50)) as page_size
  ), upcoming as materialized (
    select c.id,c.name,c.phone,d.kind,min(next.event_date-b.today) as "inDays"
    from public.customers c
    cross join bounds b
    cross join lateral (values ('birthday',c.birthday),('anniversary',c.anniversary)) d(kind,original)
    cross join lateral (values (extract(year from b.today)::int),(extract(year from b.today)::int+1)) year(y)
    cross join lateral (
      select make_date(year.y,extract(month from d.original)::int,1) as first_day
    ) month
    cross join lateral (
      select month.first_day+least(extract(day from d.original)::int,
        (month.first_day+interval '1 month')::date-month.first_day)-1 as event_date
    ) next
    where d.original is not null and next.event_date between b.today and b.today+30
    group by c.id,c.name,c.phone,d.kind
  ), paging as (
    select b.page_size,stats.total,least(b.wanted,greatest(1,(stats.total+b.page_size-1)/b.page_size)) as page
    from bounds b cross join (select count(*)::int as total from upcoming) stats
  ), page_items as (
    select * from upcoming order by "inDays",id,kind
    limit (select page_size from paging) offset (select (page-1)*page_size from paging)
  )
  select jsonb_build_object('total',total,'page',page,'perPage',page_size,
    'pageCount',greatest(1,(total+page_size-1)/page_size),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'customer',jsonb_build_object('id',id,'name',name,'phone',phone),
      'kind',kind,'inDays',"inDays") order by "inDays",id,kind) from page_items),'[]'::jsonb))
  from paging
$$;
revoke all on function public.upcoming_customer_occasions(integer,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.upcoming_customer_occasions(integer,integer,timestamptz) to service_role;
