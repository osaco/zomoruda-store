-- Existing orders retain their original physical deductions. New orders reserve stock.
alter table public.products add column stock_reserved integer not null default 0,
  add constraint valid_reserved_stock check (stock_reserved >= 0 and stock_qty >= stock_reserved),
  add column available_qty integer generated always as (stock_qty - stock_reserved) stored,
  add column inventory_version integer not null default 0;
alter table public.orders add column inventory_state text not null default 'legacy'
  check (inventory_state in ('legacy','held','approved','released')),
  add column coupon_id uuid references public.coupons(id) on delete set null,
  add column completed_at timestamptz,
  add column collected_at timestamptz;
alter table public.coupons add column reserved_count integer not null default 0 check(reserved_count >= 0);

create table private.order_stock (
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null,
  quantity integer not null check(quantity > 0),
  finite_stock boolean not null,
  primary key(order_id,product_id)
);
create table private.store_audit (
  id bigint generated always as identity primary key,
  actor text not null, action text not null, target uuid, details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
alter table private.order_stock enable row level security;
alter table private.store_audit enable row level security;

update public.orders o set coupon_id=c.id from public.coupons c where c.code=o.coupon_code;
update public.orders o set completed_at=coalesce(
  (select max(h.created_at) from public.order_status_history h where h.order_id=o.id and h.status='delivered'),o.created_at)
where status='delivered';
update public.orders set collected_at=completed_at where status='delivered' and payment_method='cash_on_delivery';
insert into private.order_stock
select o.id,p.id,sum((item->>'quantity')::integer)::integer,p.availability <> 'made_to_order'
from public.orders o cross join lateral jsonb_array_elements(o.items) item
join public.products p on p.id::text=item->>'productId'
group by o.id,p.id,p.availability having sum((item->>'quantity')::integer)>0;
update public.products p set sold_count=greatest(0,p.sold_count - pending.units)
from (select st.product_id,sum(st.quantity)::integer units from private.order_stock st
      join public.orders o on o.id=st.order_id where o.status not in ('cancelled','delivered') group by st.product_id) pending
where p.id=pending.product_id;
update public.coupons c set
  used_count=greatest(
    (select count(*) from public.orders o where o.coupon_id=c.id and o.status='delivered'),
    c.used_count-(select count(*) from public.orders o where o.coupon_id=c.id and o.status not in ('cancelled','delivered'))
  ),
  reserved_count=(select count(*) from public.orders o where o.coupon_id=c.id and o.status not in ('cancelled','delivered'));
update public.customers c set
  orders_count=(select count(*) from public.orders o where o.customer_id=c.id and o.status='delivered'),
  total_spent=coalesce((select sum(total) from public.orders o where o.customer_id=c.id and o.status='delivered' and o.collected_at is not null),0);
create index orders_collected_at_idx on public.orders(collected_at) where collected_at is not null;
create index orders_completed_at_idx on public.orders(completed_at) where completed_at is not null;
create index orders_unapproved_idx on public.orders(created_at) where inventory_state='held';
create index orders_coupon_id_idx on public.orders(coupon_id) where coupon_id is not null;

create function private.bump_inventory_version() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.stock_qty is distinct from old.stock_qty or new.availability is distinct from old.availability then
    new.inventory_version := old.inventory_version+1;
  end if;
  return new;
end $$;
create trigger bump_inventory_version before update on public.products
for each row execute function private.bump_inventory_version();

create or replace function public.place_checkout_order(
  p_order jsonb,
  p_customer_name text,
  p_customer_phone text,
  p_birthday date,
  p_coupon_id uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id uuid;
  v_product public.products%rowtype;
  v_zone public.delivery_zones%rowtype;
  v_coupon public.coupons%rowtype;
  v_customer_id uuid;
  v_order_id uuid;
  v_item jsonb;
  v_option jsonb;
  v_delta numeric;
  v_delta_sum numeric;
  v_customization_sum numeric;
  v_line_total numeric;
  v_subtotal numeric := 0;
  v_delivery_fee numeric := 0;
  v_discount numeric := 0;
  v_raw_discount numeric := 0;
  v_total numeric;
  v_quantity integer;
  v_group_key text;
  v_box_id uuid;
  v_box_capacity integer;
  v_box_units integer;
  v_box_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if coalesce(jsonb_typeof(p_order->'items') <> 'array', true) then
    raise exception 'CHECKOUT_CONFLICT';
  end if;
  if jsonb_array_length(p_order->'items') = 0
     or p_customer_name is null or length(trim(p_customer_name)) < 2
     or p_customer_phone is null then
    raise exception 'CHECKOUT_CONFLICT';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_order->'items') as entry(value)
    where coalesce((entry.value->>'isGiftBox')::boolean, false)
      and nullif(entry.value->>'giftBoxKey', '') is null
  ) then raise exception 'CHECKOUT_CONFLICT'; end if;

  -- Lock all SKUs in a stable order so inventory and product configuration
  -- stay fixed while prices, box capacity, and eligibility are checked.
  for v_product_id in
    select distinct (entry.value->>'productId')::uuid
    from jsonb_array_elements(p_order->'items') as entry(value)
    order by 1
  loop
    select * into v_product from public.products where id = v_product_id for update;
    if not found or not v_product.is_active then raise exception 'CHECKOUT_CONFLICT'; end if;
  end loop;

  -- Validate each composed box and its contents before reserving any stock.
  for v_group_key in
    select distinct entry.value->>'giftBoxKey'
    from jsonb_array_elements(p_order->'items') as entry(value)
    where nullif(entry.value->>'giftBoxKey', '') is not null
  loop
    select count(*) into v_box_count
    from jsonb_array_elements(p_order->'items') as entry(value)
    join public.products box_product on box_product.id = (entry.value->>'productId')::uuid
    where entry.value->>'giftBoxKey' = v_group_key
      and nullif(entry.value->>'giftBoxId', '') is null
      and box_product.is_gift_box;
    if v_box_count <> 1 then raise exception 'CHECKOUT_CONFLICT'; end if;

    select box_product.id, box_product.gift_box_capacity
      into v_box_id, v_box_capacity
    from jsonb_array_elements(p_order->'items') as entry(value)
    join public.products box_product on box_product.id = (entry.value->>'productId')::uuid
    where entry.value->>'giftBoxKey' = v_group_key
      and nullif(entry.value->>'giftBoxId', '') is null
      and box_product.is_gift_box;

    select coalesce(sum((entry.value->>'quantity')::integer), 0)::integer, count(*)::integer
      into v_box_units, v_box_count
    from jsonb_array_elements(p_order->'items') as entry(value)
    where entry.value->>'giftBoxKey' = v_group_key
      and (entry.value->>'giftBoxId')::uuid = v_box_id;
    if v_box_count < 1 or v_box_units < 1 or v_box_units > v_box_capacity then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_order->'items') as entry(value)
      left join public.products content_product on content_product.id = (entry.value->>'productId')::uuid
      where entry.value->>'giftBoxKey' = v_group_key
        and (entry.value->>'giftBoxId')::uuid = v_box_id
        and (content_product.id is null or not content_product.allow_in_gift_box or content_product.is_gift_box)
    ) then raise exception 'CHECKOUT_CONFLICT'; end if;

    if exists (
      select 1 from jsonb_array_elements(p_order->'items') as entry(value)
      where entry.value->>'giftBoxKey' = v_group_key
        and entry.value->>'productId' <> v_box_id::text
        and coalesce(entry.value->>'giftBoxId', '') <> v_box_id::text
    ) then raise exception 'CHECKOUT_CONFLICT'; end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(p_order->'items') as entry(value)
    where nullif(entry.value->>'giftBoxId', '') is not null
      and nullif(entry.value->>'giftBoxKey', '') is null
  ) then raise exception 'CHECKOUT_CONFLICT'; end if;

  -- Lock each SKU once in a stable order; boxes and contents share this transaction.
  for v_product_id in
    select distinct (entry.value->>'productId')::uuid
    from jsonb_array_elements(p_order->'items') as entry(value)
    order by 1
  loop
    select * into v_product from public.products where id = v_product_id for update;
    if not found or not v_product.is_active or v_product.availability = 'out_of_stock' then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    select coalesce(sum((entry.value->>'quantity')::integer), 0)::integer into v_quantity
    from jsonb_array_elements(p_order->'items') as entry(value)
    where (entry.value->>'productId')::uuid = v_product_id;
    if v_quantity < 1 or (v_product.availability = 'in_stock' and v_product.available_qty < v_quantity) then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    if v_product.availability='in_stock' then
      update public.products set stock_reserved=stock_reserved+v_quantity where id=v_product_id;
    end if;
  end loop;

  if exists(select 1 from jsonb_array_elements(p_order->'items') i join public.products box on box.id=(i->>'giftBoxId')::uuid
    where box.gift_box_product_ids is not null and not ((i->>'productId')::uuid=any(box.gift_box_product_ids))) then
    raise exception 'CHECKOUT_CONFLICT';
  end if;

  -- Reprice every line and customization using locked product data.
  for v_item in select entry.value from jsonb_array_elements(p_order->'items') as entry(value)
  loop
    v_product_id := (v_item->>'productId')::uuid;
    select * into v_product from public.products where id = v_product_id;
    if v_product.price <> (v_item->>'price')::numeric
       or coalesce((v_item->>'isGiftBox')::boolean, false) <> v_product.is_gift_box then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    if exists (
      select 1 from public.product_options required_option
      where required_option.product_id = v_product_id and required_option.is_required
        and not exists (
          select 1 from jsonb_array_elements(coalesce(v_item->'options', '[]'::jsonb)) as picked(value)
          where picked.value->>'nameAr' = required_option.name_ar
        )
    ) then raise exception 'CHECKOUT_CONFLICT'; end if;

    v_delta_sum := 0;
    for v_option in select picked.value from jsonb_array_elements(coalesce(v_item->'options', '[]'::jsonb)) as picked(value)
    loop
      select (choice.value->>'price_delta')::numeric into v_delta
      from public.product_options product_option,
           jsonb_array_elements(product_option.values) as choice(value)
      where product_option.product_id = v_product_id
        and product_option.name_ar = v_option->>'nameAr'
        and choice.value->>'value_ar' = v_option->>'valueAr'
      limit 1;
      if not found or v_delta <> coalesce((v_option->>'priceDelta')::numeric, 0) then
        raise exception 'CHECKOUT_CONFLICT';
      end if;
      v_delta_sum := v_delta_sum + v_delta;
    end loop;

    if (v_product.name_required and nullif(trim(coalesce(v_item->>'customName', '')), '') is null)
       or (not v_product.allow_name and nullif(trim(coalesce(v_item->>'customName', '')), '') is not null)
       or (v_product.card_message_required and nullif(trim(coalesce(v_item->>'cardMessage', '')), '') is null)
       or (not v_product.allow_card_message and nullif(trim(coalesce(v_item->>'cardMessage', '')), '') is not null)
       or (v_product.photo_required and nullif(v_item->>'photoPath', '') is null)
       or (not v_product.allow_photo_upload and nullif(v_item->>'photoPath', '') is not null) then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    v_customization_sum := 0;
    if nullif(trim(coalesce(v_item->>'customName', '')), '') is not null then v_customization_sum := v_customization_sum + v_product.name_price; end if;
    if nullif(trim(coalesce(v_item->>'cardMessage', '')), '') is not null then v_customization_sum := v_customization_sum + v_product.card_message_price; end if;
    if nullif(v_item->>'photoPath', '') is not null then v_customization_sum := v_customization_sum + v_product.photo_price; end if;
    if coalesce((v_item->>'nameFee')::numeric, 0) <> (case when nullif(trim(coalesce(v_item->>'customName', '')), '') is not null then v_product.name_price else 0 end)
       or coalesce((v_item->>'cardMessageFee')::numeric, 0) <> (case when nullif(trim(coalesce(v_item->>'cardMessage', '')), '') is not null then v_product.card_message_price else 0 end)
       or coalesce((v_item->>'photoFee')::numeric, 0) <> (case when nullif(v_item->>'photoPath', '') is not null then v_product.photo_price else 0 end) then
      raise exception 'CHECKOUT_CONFLICT';
    end if;

    v_quantity := (v_item->>'quantity')::integer;
    v_line_total := round(greatest(0, v_product.price + v_delta_sum + v_customization_sum) * v_quantity, 2);
    if v_quantity < 1 or v_quantity > 50 or v_line_total <> (v_item->>'lineTotal')::numeric then
      raise exception 'CHECKOUT_CONFLICT';
    end if;
    v_subtotal := v_subtotal + v_line_total;
  end loop;
  v_subtotal := round(v_subtotal, 2);
  if v_subtotal <> (p_order->>'subtotal')::numeric then raise exception 'CHECKOUT_CONFLICT'; end if;

  if p_order->>'fulfillment' = 'delivery' then
    select * into v_zone from public.delivery_zones where id = (p_order->>'zoneId')::uuid for share;
    if not found or not v_zone.is_active
       or (v_zone.min_order is not null and v_subtotal < v_zone.min_order) then raise exception 'CHECKOUT_CONFLICT'; end if;
    v_delivery_fee := v_zone.fee;
  elsif p_order->>'fulfillment' <> 'pickup' then
    raise exception 'CHECKOUT_CONFLICT';
  end if;
  if v_delivery_fee <> (p_order->>'deliveryFee')::numeric then raise exception 'CHECKOUT_CONFLICT'; end if;

  if p_coupon_id is not null then
    select * into v_coupon from public.coupons where id = p_coupon_id for update;
    if not found or not v_coupon.is_active
       or (v_coupon.starts_at is not null and v_coupon.starts_at > v_now)
       or (v_coupon.ends_at is not null and v_coupon.ends_at < v_now)
       or (v_coupon.usage_limit is not null and v_coupon.used_count + v_coupon.reserved_count >= v_coupon.usage_limit)
       or (v_coupon.min_order is not null and v_subtotal < v_coupon.min_order)
       or v_coupon.code <> p_order->>'couponCode' then raise exception 'CHECKOUT_CONFLICT'; end if;
    v_raw_discount := case when v_coupon.type = 'fixed' then v_coupon.value else v_subtotal * v_coupon.value / 100 end;
    v_discount := round(least(v_subtotal, least(v_raw_discount, coalesce(v_coupon.max_discount, v_raw_discount))), 2);
    if v_discount <> (p_order->>'discount')::numeric then raise exception 'CHECKOUT_CONFLICT'; end if;
    update public.coupons set reserved_count = reserved_count + 1 where id = p_coupon_id;
  elsif coalesce(p_order->>'couponCode', '') <> '' or (p_order->>'discount')::numeric <> 0 then
    raise exception 'CHECKOUT_CONFLICT';
  end if;

  v_total := round(greatest(0, v_subtotal + v_delivery_fee - v_discount), 2);
  if v_total <> (p_order->>'total')::numeric
     or p_customer_name <> p_order->>'customerName'
     or p_customer_phone <> p_order->>'customerPhone' then raise exception 'CHECKOUT_CONFLICT'; end if;

  insert into public.customers as existing_customer (name, phone, birthday)
  values (p_customer_name, p_customer_phone, p_birthday)
  on conflict (phone) do update
    set name = coalesce(nullif(existing_customer.name, ''), excluded.name),
        birthday = coalesce(excluded.birthday, existing_customer.birthday)
  returning id into v_customer_id;

  insert into public.orders (
    customer_id, customer_name, customer_phone, zone_id, zone_name_ar, address, items,
    subtotal, delivery_fee, discount, total, coupon_code, fulfillment, delivery_date,
    time_slot, payment_method, receipt_path, notes, inventory_state, coupon_id
  ) values (
    v_customer_id, p_customer_name, p_customer_phone,
    nullif(p_order->>'zoneId', '')::uuid, nullif(p_order->>'zoneNameAr', ''), nullif(p_order->>'address', ''), p_order->'items',
    v_subtotal, v_delivery_fee, v_discount, v_total, nullif(p_order->>'couponCode', ''),
    (p_order->>'fulfillment')::public.fulfillment, nullif(p_order->>'deliveryDate', '')::date,
    nullif(p_order->>'timeSlot', ''), (p_order->>'paymentMethod')::public.payment_method,
    nullif(p_order->>'receiptPath', ''), nullif(p_order->>'notes', ''), 'held', p_coupon_id
  ) returning id into v_order_id;

  insert into public.order_status_history (order_id, status, note) values (v_order_id, 'new', 'تم استلام الطلب');
  insert into private.order_stock
    select v_order_id,p.id,sum((item->>'quantity')::integer)::integer,p.availability='in_stock'
      from jsonb_array_elements(p_order->'items') item join public.products p on p.id=(item->>'productId')::uuid
      group by p.id,p.availability;
  return v_order_id;
end;
$$;

create or replace function public.transition_order_status(
  p_id uuid, p_status public.order_status, p_note text, p_by text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  existing public.orders%rowtype;
  line private.order_stock%rowtype;
  sku public.products%rowtype;
  coupon public.coupons%rowtype;
  target text;
  was_complete boolean;
  completes boolean;
  was_open boolean;
  opens boolean;
  captured timestamptz;
begin
  select * into existing from public.orders where id=p_id for update;
  if not found then return null; end if;
  if p_by='customer' and (existing.status <> 'new' or p_status <> 'confirmed') then return p_id; end if;
  target := case when p_status='cancelled' then 'released'
    when existing.inventory_state='legacy' and existing.status <> 'cancelled' then 'legacy'
    when existing.inventory_state='approved' then 'approved'
    when p_status<>'new' and p_by is distinct from 'customer' then 'approved'
    else 'held' end;
  if existing.status=p_status and existing.inventory_state=target then return p_id; end if;

  for line in select * from private.order_stock where order_id=p_id order by product_id loop
    select * into sku from public.products where id=line.product_id for update;
    if not found then
      if target='released' then continue; end if;
      raise exception 'ORDER_STOCK_CONFLICT';
    end if;

    if existing.status='cancelled' and target <> 'released' then
      if not sku.is_active or sku.availability='out_of_stock'
         or (line.finite_stock and sku.available_qty<line.quantity)
         or line.finite_stock is distinct from (sku.availability='in_stock') then
        raise exception 'ORDER_STOCK_CONFLICT';
      end if;
      if line.finite_stock then
        update public.products set
          stock_reserved=stock_reserved + case when target='held' then line.quantity else 0 end,
          stock_qty=stock_qty - case when target='approved' then line.quantity else 0 end where id=sku.id;
      end if;
    elsif existing.inventory_state='held' and target in ('approved','released') and line.finite_stock then
      update public.products set stock_reserved=stock_reserved-line.quantity,
        stock_qty=stock_qty - case when target='approved' then line.quantity else 0 end where id=sku.id;
    elsif existing.inventory_state in ('approved','legacy') and existing.status<>'cancelled'
        and target='released' and line.finite_stock then
      update public.products set stock_qty=stock_qty+line.quantity,
        availability=case when existing.inventory_state='legacy' and availability='out_of_stock' and stock_qty=0 and is_active
                          then 'in_stock'::public.availability else availability end where id=sku.id;
    end if;
    if (p_status='delivered') is distinct from (existing.status='delivered') then
      update public.products set sold_count=greatest(0,sold_count+line.quantity*
        ((p_status='delivered')::integer-(existing.status='delivered')::integer)) where id=sku.id;
    end if;
  end loop;
  if existing.status='cancelled' and target<>'released' and exists (
    select 1 from jsonb_array_elements(existing.items) item where not exists (
      select 1 from private.order_stock st where st.order_id=p_id and st.product_id::text=item->>'productId')
  ) then raise exception 'ORDER_STOCK_CONFLICT'; end if;

  was_complete := existing.status='delivered';
  completes := p_status='delivered';
  was_open := existing.status not in ('cancelled','delivered');
  opens := p_status not in ('cancelled','delivered');
  if existing.coupon_id is not null then
    select * into coupon from public.coupons where id=existing.coupon_id for update;
    if existing.status='cancelled' and p_status<>'cancelled' and
       (not coupon.is_active or coupon.starts_at>now() or coupon.ends_at<now() or
        coupon.used_count+coupon.reserved_count>=coupon.usage_limit) then raise exception 'ORDER_STOCK_CONFLICT'; end if;
    update public.coupons set used_count=used_count+completes::integer-was_complete::integer,
      reserved_count=reserved_count+opens::integer-was_open::integer where id=coupon.id
      and (opens is distinct from was_open or completes is distinct from was_complete);
  end if;

  captured := case when completes and existing.payment_method='cash_on_delivery' then coalesce(existing.collected_at,now())
    else existing.collected_at end;
  if existing.customer_id is not null and completes is distinct from was_complete then
    update public.customers set orders_count=orders_count+completes::integer-was_complete::integer,
      total_spent=total_spent +
       (case when completes and captured is not null then existing.total else 0 end) -
       (case when was_complete and existing.collected_at is not null then existing.total else 0 end)
      where id=existing.customer_id;
  end if;

  update public.orders set status=p_status, inventory_state=target,
    completed_at=case when completes then coalesce(existing.completed_at,now()) end, collected_at=captured where id=p_id;
  if existing.status<>p_status then
    insert into public.order_status_history(order_id,status,note,created_by) values(p_id,p_status,p_note,p_by);
  end if;
  insert into private.store_audit(actor,action,target,details) values
    (coalesce(p_by,'system'),'order_transition',p_id,
     jsonb_build_object('from',existing.status,'to',p_status,'inventory',target));
  return p_id;
end $$;

create function public.record_order_payment(p_id uuid, p_by text)
returns uuid language plpgsql security definer set search_path='' as $$
declare existing public.orders%rowtype;
begin
  select * into existing from public.orders where id=p_id for update;
  if not found or existing.status='cancelled' or existing.payment_method<>'bank_transfer' then return null; end if;
  if existing.collected_at is not null then return p_id; end if;
  update public.orders set collected_at=now() where id=p_id;
  if existing.status='delivered' then
    update public.customers set total_spent=total_spent+existing.total where id=existing.customer_id;
  end if;
  insert into private.store_audit(actor,action,target) values(p_by,'bank_payment_confirmed',p_id);
  return p_id;
end $$;
revoke all on function public.record_order_payment(uuid,text) from public,anon,authenticated;
grant execute on function public.record_order_payment(uuid,text) to service_role;

create function public.expire_held_orders()
returns integer language plpgsql security definer set search_path='' as $$
declare entry record; affected integer := 0;
begin
  -- Job invocations are serialized. Every order still locks stock in SKU order.
  if not pg_try_advisory_xact_lock(86228412) then return 0; end if;
  for entry in select id from public.orders where inventory_state='held'
    and created_at<now()-interval '2 days' order by created_at limit 20 for update skip locked loop
    perform public.transition_order_status(entry.id,'cancelled','انتهت مهلة اعتماد الطلب','system');
    affected := affected+1;
  end loop;
  return affected;
end $$;
revoke all on function public.expire_held_orders() from public,anon,authenticated;
grant execute on function public.expire_held_orders() to service_role;
create or replace function public.save_catalog_product(p_id uuid, p_product jsonb, p_images jsonb, p_options jsonb, p_occasions uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.products := jsonb_populate_record(null::public.products, p_product);
  saved uuid;
  current_sku public.products%rowtype;
begin
  if item.gift_box_product_ids is not null and (
    not item.is_gift_box or cardinality(item.gift_box_product_ids) = 0 or exists (
      select 1 from unnest(item.gift_box_product_ids) x where not exists
        (select 1 from public.products p where p.id = x and p.allow_in_gift_box and not p.is_gift_box)
    )
  ) then raise exception 'Invalid gift box contents'; end if;
  if p_id is null then
    insert into public.products (name_ar, slug, description_ar, price, compare_at_price, category_id, stock_qty, availability, is_featured, is_new, is_active, allow_name, name_required, name_price, allow_card_message, card_message_required, card_message_price, allow_photo_upload, photo_required, photo_price, is_gift_box, gift_box_capacity, gift_box_product_ids, allow_in_gift_box)
    values (item.name_ar, item.slug, item.description_ar, item.price, item.compare_at_price, item.category_id, item.stock_qty, item.availability, item.is_featured, item.is_new, item.is_active, item.allow_name, item.name_required, item.name_price, item.allow_card_message, item.card_message_required, item.card_message_price, item.allow_photo_upload, item.photo_required, item.photo_price, item.is_gift_box, item.gift_box_capacity, item.gift_box_product_ids, item.allow_in_gift_box) returning id into saved;
  else
    select * into current_sku from public.products where id=p_id for update;
    if not found then return null; end if;
    if p_product ? 'inventory_version' and item.inventory_version is distinct from current_sku.inventory_version then
      raise exception 'STALE_INVENTORY';
    end if;
    if not p_product ? 'inventory_version' then
      item.stock_qty := current_sku.stock_qty;
      item.availability := current_sku.availability;
    end if;
    if item.stock_qty < current_sku.stock_reserved or
       (current_sku.stock_reserved > 0 and item.availability='made_to_order') then raise exception 'RESERVED_STOCK'; end if;
    update public.products set
      name_ar = item.name_ar,
      slug = item.slug,
      description_ar = item.description_ar,
      price = item.price,
      compare_at_price = item.compare_at_price,
      category_id = item.category_id,
      stock_qty = item.stock_qty,
      availability = item.availability,
      is_featured = item.is_featured,
      is_new = item.is_new,
      is_active = item.is_active,
      allow_name = item.allow_name,
      name_required = item.name_required,
      name_price = item.name_price,
      allow_card_message = item.allow_card_message,
      card_message_required = item.card_message_required,
      card_message_price = item.card_message_price,
      allow_photo_upload = item.allow_photo_upload,
      photo_required = item.photo_required,
      photo_price = item.photo_price,
      is_gift_box = item.is_gift_box,
      gift_box_capacity = item.gift_box_capacity,
      gift_box_product_ids = item.gift_box_product_ids,
      allow_in_gift_box = item.allow_in_gift_box
    where id = p_id returning id into saved;
    if saved is null then return null; end if;
    delete from public.product_images where product_id = saved;
    delete from public.product_options where product_id = saved;
    delete from public.product_occasions where product_id = saved;
  end if;
  insert into public.product_images(product_id,url,alt_ar,sort_order,is_primary)
    select saved, x->>'url', x->>'altAr', n-1, n=1 from jsonb_array_elements(p_images) with ordinality a(x,n);
  insert into public.product_options(product_id,name_ar,is_required,sort_order,values)
    select saved,x->>'nameAr',(x->>'isRequired')::boolean,n-1,
      (select jsonb_agg(jsonb_build_object('value_ar',v->>'valueAr','price_delta',v->'priceDelta') order by idx)
       from jsonb_array_elements(x->'values') with ordinality v(v,idx))
    from jsonb_array_elements(p_options) with ordinality a(x,n);
  insert into public.product_occasions(product_id,occasion_id) select saved,unnest(p_occasions);
  insert into private.store_audit(actor,action,target,details) values (
    coalesce(p_product->>'actor','admin'),
    case when p_id is null then 'product_created' else 'product_edited' end,saved,
    jsonb_build_object('physicalStock',item.stock_qty,'price',item.price));
  return saved;
end $$;

create function public.archive_catalog_product(p_id uuid,p_by text)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.products set is_active=false where id=p_id and is_active;
  if found then insert into private.store_audit(actor,action,target) values(p_by,'product_archived',p_id); end if;
end $$;
revoke all on function public.archive_catalog_product(uuid,text) from public,anon,authenticated;
grant execute on function public.archive_catalog_product(uuid,text) to service_role;

create or replace function public.store_sales_summary(p_days integer) returns jsonb
language sql stable set search_path = '' as $$
  with bounds as (
    select greatest(1,least(365,p_days)) as days, (now() at time zone 'Asia/Gaza')::date today
  ), recent as materialized (
    select o.id,o.total,o.items,o.status,o.created_at from public.orders o,bounds b
    where o.created_at >= ((b.today-b.days+1)::timestamp at time zone 'Asia/Gaza')
  ), sales as (
    select o.id,o.total,o.items,o.completed_at as created_at from public.orders o,bounds b
    where o.completed_at >= ((b.today-b.days+1)::timestamp at time zone 'Asia/Gaza')
  ),
  daily as (select (created_at at time zone 'Asia/Gaza')::date as sale_day,sum(total) revenue,count(*) orders from sales group by 1),
  points as (select b.today-i as sale_day from bounds b,generate_series(0,b.days-1) i),
  top_items as (
    select item->>'productId' as "productId", (array_agg(item->>'nameAr' order by created_at desc,id))[1] as "nameAr",
      sum((item->>'quantity')::integer) quantity, sum((item->>'lineTotal')::numeric) revenue
    from sales cross join lateral jsonb_array_elements(items) item
    group by item->>'productId' order by revenue desc, "productId" limit 10
  ) select jsonb_build_object(
    'collectedRevenue', (select coalesce(sum(o.total),0) from public.orders o,bounds b
       where o.collected_at >= ((b.today-b.days+1)::timestamp at time zone 'Asia/Gaza')),
    'revenue',coalesce(sum(total),0),'orders',count(*),'averageOrder',coalesce(round(avg(total),2),0),
    'byDay',(select jsonb_agg(jsonb_build_object('day',p.sale_day,'revenue',coalesce(d.revenue,0),'orders',coalesce(d.orders,0)) order by p.sale_day) from points p left join daily d using(sale_day)),
    'topProducts',coalesce((select jsonb_agg(to_jsonb(t) order by t.revenue desc,t."productId") from top_items t),'[]'::jsonb),
    'byStatus',(select jsonb_object_agg(st,coalesce(n,0)) from unnest(enum_range(null::public.order_status)) st left join (select status,count(*) n from recent group by status) counts on counts.status=st)
  ) from sales
$$;
create or replace function public.submit_checkout(p_key text, p_order jsonb, p_customer_name text, p_customer_phone text, p_birthday date, p_coupon_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved uuid;
  attachment text;
begin
  if p_key is null or length(p_key) < 32 then raise exception 'Missing checkout key'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key,0));
  select id into saved from public.orders where checkout_key=p_key;
  if saved is not null then return saved; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_phone,1));
  if (select count(*) from public.orders where customer_phone=p_customer_phone and (inventory_state='held' or status='new')) >= 2 then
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
  saved := public.place_checkout_order(p_order,p_customer_name,p_customer_phone,p_birthday,p_coupon_id);
  update public.orders set checkout_key=p_key where id=saved;
  return saved;
end $$;


create index orders_held_phone_idx on public.orders(customer_phone) where inventory_state='held';
create index products_active_available_idx on public.products(available_qty,id) where is_active and availability='in_stock';
revoke execute on function public.place_checkout_order(jsonb,text,text,date,uuid) from service_role;
