-- Synthetic references for the paired database and media restore drill.
with category as (
  insert into public.categories (name_ar, slug)
  values ('Restore fixture', 'restore-media-category') returning id
), product as (
  insert into public.products (name_ar, slug, price, category_id)
  select 'Restore fixture', 'restore-media-item', 25, id from category returning id
)
insert into public.product_images (product_id, url)
select id, 'https://fixture.invalid/storage/v1/object/public/products/item.webp' from product;

insert into public.orders (customer_name, customer_phone, items, subtotal, total,
  fulfillment, payment_method, receipt_path)
values ('Restore fixture', 'fixture-restore-media', '[]', 25, 25, 'pickup', 'bank_transfer',
  'receipts/draft/restore-fixture/receipt.webp');
