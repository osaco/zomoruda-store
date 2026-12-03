-- Synthetic references for the paired database and media restore drill.
with category as (
  insert into public.categories (name_ar, slug, image_url)
  values ('Restore fixture', 'restore-media-category', 'https://fixture.invalid/storage/v1/object/public/products/item.webp') returning id
), product as (
  insert into public.products (name_ar, slug, price, category_id)
  select 'Restore fixture', 'restore-media-item', 25, id from category returning id
)
insert into public.product_images (product_id, url)
select id, 'https://fixture.invalid/storage/v1/object/public/products/item.webp' from product;

insert into public.banners (title_ar, image_url)
values ('Restore fixture', 'https://fixture.invalid/storage/v1/object/public/products/item.webp');

insert into public.settings (key, value) values
  ('home_hero_image', 'https://fixture.invalid/storage/v1/object/public/products/item.webp'),
  ('home_box_image', 'https://media.fixture.invalid/catalog/new-box.webp')
on conflict (key) do update set value = excluded.value;

insert into public.orders (customer_name, customer_phone, items, subtotal, total,
  fulfillment, payment_method, receipt_path)
values ('Restore fixture', 'fixture-restore-media',
  '[{"imageUrl":"https://fixture.invalid/storage/v1/object/public/products/item.webp"}]', 25, 25, 'pickup', 'bank_transfer',
  'receipts/draft/restore-fixture/receipt.webp');
