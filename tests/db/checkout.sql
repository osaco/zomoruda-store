begin;
do $$
declare
  cat uuid; sku uuid; saved uuid; retried uuid; draft jsonb;
  phone text := '0590000000';
  first_key text := gen_random_uuid()::text;
begin
  insert into public.categories(name_ar,slug) values ('Fixture','fixture-category') returning id into cat;
  insert into public.products(name_ar,slug,category_id,stock_qty,price) values ('Fixture','fixture-product',cat,2,25) returning id into sku;
  draft := jsonb_build_object('customerName','Fixture','customerPhone',phone,'fulfillment','pickup',
      'paymentMethod','cash_on_delivery','deliveryFee',0,'discount',0,'total',25,'subtotal',25,
      'items',jsonb_build_array(jsonb_build_object('productId',sku,'price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb)));
  saved := public.submit_checkout(first_key,draft,'Fixture',phone,null,null);
  retried := public.submit_checkout(first_key,draft,'Fixture',phone,null,null);
  if saved is null or retried is distinct from saved or (select available_qty from public.products where id=sku) <> 1 then
    raise exception 'Retry changed order or inventory';
  end if;
  if (select stock_qty from public.products where id=sku) <> 2 then raise exception 'Checkout debited stock before approval'; end if;
  perform public.confirm_new_customer_order(saved);
  if (select stock_qty from public.products where id=sku) <> 2 then raise exception 'Customer approved physical debit'; end if;
  perform public.advance_order_status(saved,'confirmed','confirmed',null,'admin:fixture');
  perform public.advance_order_status(saved,'confirmed','confirmed',null,'admin:fixture');
  if (select stock_qty from public.products where id=sku) <> 1 then raise exception 'Approval did not debit exactly once'; end if;
  perform public.submit_checkout(gen_random_uuid()::text,draft,'Fixture',phone,null,null);
  update public.products set stock_qty=5 where id=sku;
  perform public.submit_checkout(gen_random_uuid()::text,draft,'Fixture',phone,null,null);
  begin
    perform public.submit_checkout(gen_random_uuid()::text,draft,'Fixture',phone,null,null);
    raise exception 'Pending order limit missing';
  exception when raise_exception then
    if sqlerrm <> 'PENDING_LIMIT' then raise; end if;
  end;
  begin
    perform public.save_catalog_product(sku,jsonb_build_object('inventory_version',0),'[]','[]','{}');
    raise exception 'Stale inventory version accepted';
  exception when raise_exception then
    if sqlerrm <> 'STALE_INVENTORY' then raise; end if;
  end;
  perform public.transition_order_status(saved,'cancelled','fixture','fixture');
  if (select stock_qty from public.products where id=sku) <> 6 then raise exception 'Cancellation failed to return stock'; end if;
end $$;
rollback;
