-- Reserve before object storage. An interrupted upload consumes a bounded reservation.
create table private.upload_budgets (
  subject text primary key,
  since timestamptz not null,
  files integer not null,
  bytes bigint not null
);
revoke all on private.upload_budgets from public, anon, authenticated;
alter table private.upload_budgets enable row level security;

create function public.reserve_cart_upload(p_cart text, p_bytes integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare accepted boolean;
begin
  if p_cart is null or p_cart !~ '^[A-Za-z0-9_-]{43}$' or p_bytes is null or p_bytes not between 1 and 4194304 then
    return false;
  end if;
  insert into private.upload_budgets as b values (p_cart, now(), 1, p_bytes)
  on conflict (subject) do update set
    since = case when b.since <= now() - interval '2 days' then now() else b.since end,
    files = case when b.since <= now() - interval '2 days' then 1 else b.files + 1 end,
    bytes = case when b.since <= now() - interval '2 days' then excluded.bytes else b.bytes + excluded.bytes end
  where b.since <= now() - interval '2 days' or (b.files < 12 and b.bytes + excluded.bytes <= 16777216)
  returning true into accepted;
  return coalesce(accepted, false);
end $$;
revoke all on function public.reserve_cart_upload(text, integer) from public, anon, authenticated;
grant execute on function public.reserve_cart_upload(text, integer) to service_role;

create function public.prune_temporary_counters()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from private.upload_budgets where since < now() - interval '3 days';
  delete from public.request_rate_limits where window_started_at < now() - interval '3 days';
end $$;
revoke all on function public.prune_temporary_counters() from public, anon, authenticated;
grant execute on function public.prune_temporary_counters() to service_role;
create index if not exists orders_pending_phone_idx on public.orders(customer_phone) where status = 'new';
create index if not exists orders_receipt_cleanup_idx on public.orders(receipt_path) where receipt_path is not null;
create index if not exists orders_items_cleanup_idx on public.orders using gin(items jsonb_path_ops);

create or replace function public.submit_checkout(p_key text, p_order jsonb, p_customer_name text, p_customer_phone text, p_birthday date, p_coupon_id uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  saved uuid;
  attachment text;
begin
  if p_key is null or length(p_key) < 32 then raise exception 'Missing checkout key'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key,0));
  select id into saved from public.orders where checkout_key=p_key;
  if saved is not null then return saved; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_phone,1));
  if (select count(*) from public.orders where customer_phone=p_customer_phone and status='new') >= 2 then
    raise exception 'PENDING_LIMIT';
  end if;
  if (select count(*) > 12 or coalesce(sum((obj.metadata->>'size')::bigint),0) > 16777216
      from (select p_order->>'receiptPath' as path union select i->>'photoPath' from jsonb_array_elements(p_order->'items') i) files
      join storage.objects obj on obj.bucket_id='uploads' and obj.name=files.path) then
    raise exception 'ATTACHMENT_LIMIT';
  end if;
  for attachment in select p_order->>'receiptPath' union select i->>'photoPath' from jsonb_array_elements(p_order->'items') i loop
    if attachment is not null and not exists(select 1 from storage.objects where bucket_id='uploads' and name=attachment and created_at > now()-interval '2 days') then
      raise exception 'ATTACHMENT_EXPIRED';
    end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_order->'items') i join public.products box on box.id=(i->>'giftBoxId')::uuid
    where box.gift_box_product_ids is not null and not ((i->>'productId')::uuid = any(box.gift_box_product_ids))) then
    raise exception 'CHECKOUT_CONFLICT';
  end if;
  saved := public.place_checkout_order(p_order,p_customer_name,p_customer_phone,p_birthday,p_coupon_id);
  update public.orders set checkout_key=p_key where id=saved;
  return saved;
end $$;

-- Standalone staff operations go through the role-checked server. Direct SQL admin
-- policies must never grant a staff account full catalog or customer write access.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_users where user_id=(select auth.uid()) and is_active and role='admin')
$$;

create function public.occasion_showcase_ids()
returns table (occasion_id uuid, product_id uuid)
language sql stable set search_path = '' as $$
  select o.id, top.id from public.occasions o
  cross join lateral (
    select p.id, p.sold_count from public.product_occasions po
    join public.products p on p.id=po.product_id and p.is_active
    where po.occasion_id=o.id
    order by p.sold_count desc,p.id limit 4
  ) top
  where o.is_active order by o.sort_order,o.id,top.sold_count desc,top.id
$$;
revoke all on function public.occasion_showcase_ids() from public, anon, authenticated;
grant execute on function public.occasion_showcase_ids() to service_role;
