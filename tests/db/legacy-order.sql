-- Run immediately before the reservations migration.
with category as (insert into categories (name_ar,slug) values ('Legacy','legacy-fixture') returning id)
insert into products (name_ar,slug,category_id,price,stock_qty)
select 'Legacy', 'legacy-fixture', id,25,2 from category;

select public.place_checkout_order(
  jsonb_build_object('customerName','Legacy','customerPhone','0594000900','fulfillment','pickup',
    'paymentMethod','cash_on_delivery','deliveryFee',0,'discount',0,'total',25,'subtotal',25,
    'items',jsonb_build_array(jsonb_build_object('productId',id,'price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb))),
  'Legacy','0594000900',null,null)
from products where slug='legacy-fixture';
