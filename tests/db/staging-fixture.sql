-- Apply only to an empty, verified staging project. Wrap this file in a
-- transaction with SET LOCAL zomoruda.synthetic_fixture = 'on'.
do $$
begin
  if current_setting('zomoruda.synthetic_fixture', true) is distinct from 'on'
     or exists (select 1 from public.categories)
     or exists (select 1 from public.products)
     or exists (select 1 from public.customers)
     or exists (select 1 from public.orders) then
    raise exception 'Synthetic fixtures require an empty test database';
  end if;

  insert into public.categories (name_ar, slug, image_url, sort_order)
  select 'قسم تجريبي ' || i, 'fixture-category-' || i, '/logo.webp', i
  from generate_series(1, 8) i;

  insert into public.products (name_ar, slug, price, category_id, stock_qty, is_featured,
    is_gift_box, gift_box_capacity, allow_in_gift_box, allow_photo_upload)
  select 'هدية تجريبية ' || i, 'fixture-product-' || i, 25, c.id, 500,
    i <= 8, i % 10 = 0, case when i % 10 = 0 then 10 end, i % 10 <> 0, i % 20 = 1
  from generate_series(1, 400) i
  join public.categories c on c.slug = 'fixture-category-' || ((i - 1) % 8 + 1);

  insert into public.product_images (product_id, url, is_primary)
  select id, '/logo.webp', true from public.products;

  insert into public.product_options (product_id, name_ar, values, is_required)
  select id, 'الحجم', '[{"value_ar":"وسط","price_delta":0},{"value_ar":"كبير","price_delta":5}]', true
  from public.products where (split_part(slug, '-', 3)::integer % 4) = 0;

  insert into public.banners (title_ar, image_url, link_url)
  values ('هدية تجريبية', '/logo.webp', '/product/fixture-product-1');
  insert into public.delivery_zones (name_ar, fee) values ('منطقة تجريبية', 10);
  insert into public.coupons (code, type, value, usage_limit)
  select 'FIXTURE' || i, 'percent', 5 + i, i from generate_series(1, 10) i;

  -- These identifiers cannot be dialed. End-to-end checkout uses separate fixture numbers.
  insert into public.customers (name, phone, birthday, anniversary)
  select 'عميل تجريبي ' || i, 'fixture-' || i,
    date '1990-01-01' + (i % 365), date '2010-01-01' + (i % 365)
  from generate_series(1, 3000) i;

  insert into public.orders (customer_id, customer_name, customer_phone, items,
    subtotal, total, fulfillment, payment_method, status, inventory_state,
    created_at, completed_at, collected_at)
  select c.id, c.name, c.phone, jsonb_build_array(jsonb_build_object(
    'productId', p.id, 'nameAr', p.name_ar, 'quantity', 1, 'price', p.price,
    'lineTotal', p.price, 'options', '[]'::jsonb)), p.price, p.price,
    'pickup', 'cash_on_delivery', 'delivered', 'legacy', periods.at, periods.at, periods.at
  from generate_series(1, 13000) i
  join public.customers c on c.phone = 'fixture-' || ((i - 1) % 3000 + 1)
  join public.products p on p.slug = 'fixture-product-' || ((i - 1) % 400 + 1)
  cross join lateral (select now() - case when i <= 1000 then (i % 30) * interval '1 day'
    else interval '30 days' + ((i - 1001) % 365) * interval '1 day' end as at) periods;

  insert into public.order_status_history (order_id, status, created_at)
  select id, status, completed_at from public.orders;
  update public.customers c set orders_count = stats.n, total_spent = stats.total
  from (select customer_id, count(*) n, sum(total) total from public.orders group by customer_id) stats
  where c.id = stats.customer_id;
end $$;
