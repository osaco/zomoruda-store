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

insert into products(name_ar,slug,category_id,price,stock_qty)
select kind,kind,id,25,2 from categories cross join (values ('legacy-deleted'),('legacy-changed'),('legacy-paid'),('legacy-cancelled'),('legacy-made-finite')) t(kind)
where categories.slug='legacy-fixture';

update products set availability='made_to_order',stock_qty=0 where slug='legacy-made-finite';

do $$
declare row record; new_id uuid; phone text;
begin
  for row in select * from products where slug in ('legacy-deleted','legacy-changed','legacy-paid','legacy-cancelled','legacy-made-finite') loop
    phone := '05940009' || case row.slug when 'legacy-deleted' then '01' when 'legacy-changed' then '02' when 'legacy-paid' then '03' when 'legacy-made-finite' then '05' else '04' end;
    new_id := public.place_checkout_order(jsonb_build_object('customerName','Legacy','customerPhone',phone,
      'fulfillment','pickup','paymentMethod','cash_on_delivery','deliveryFee',0,'discount',0,'total',25,'subtotal',25,
      'items',jsonb_build_array(jsonb_build_object('productId',row.id,'price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb))),
      'Legacy',phone,null,null);
    if row.slug='legacy-deleted' then delete from products where id=row.id;
    elsif row.slug='legacy-changed' then update products set availability='made_to_order' where id=row.id;
    elsif row.slug='legacy-made-finite' then update products set availability='in_stock',stock_qty=10 where id=row.id;
    elsif row.slug='legacy-paid' then perform public.transition_order_status(new_id,'delivered',null,'fixture');
    else perform public.transition_order_status(new_id,'cancelled',null,'fixture');
    end if;
  end loop;
end $$;
