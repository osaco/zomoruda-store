begin;
do $$
declare
  category uuid; sku uuid; coupon uuid; held uuid; paid uuid; entry jsonb; state jsonb;
  fixture_time timestamptz := '2026-12-02 18:10+00';
begin
  insert into categories(name_ar,slug) values ('Correction','correction') returning id into category;
  insert into products(name_ar,slug,category_id,price,stock_qty) values ('Correction','correction',category,25,8) returning id into sku;
  insert into coupons(code,type,value,usage_limit) values ('CORRECTION','fixed',5,3) returning id into coupon;
  entry := jsonb_build_object('customerName','Test','customerPhone','0591000123','fulfillment','pickup',
    'paymentMethod','bank_transfer','deliveryFee',0,'discount',5,'total',20,'subtotal',25,'couponCode','CORRECTION',
    'items',jsonb_build_array(jsonb_build_object('productId',sku,'price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb)));
  held := public.submit_checkout(repeat('k',43),entry,'Test','0591000123',null,coupon);
  paid := public.submit_checkout(repeat('l',43),entry,'Test','0591000123',null,coupon);
  perform public.record_order_payment(paid,'fixture');
  update orders set created_at='2026-11-29 12:00+00' where id in (held,paid);

  if private.expire_unpaid_order_batch(false,fixture_time,100) < 1 then raise exception 'Expected expired unpaid order'; end if;
  perform private.expire_unpaid_order_batch(true,fixture_time,100);
  if (select status from orders where id=paid)<>'new' or (select status from orders where id=held)<>'cancelled'
     or (select stock_reserved from products where id=sku)<>1 then raise exception 'Paid expiry or failed release'; end if;
  begin
    perform public.transition_order_status(paid,'cancelled',null,'system');
    raise exception 'Paid auto-cancelled';
  exception when raise_exception then if sqlerrm<>'ORDER_PAYMENT_CONFLICT' then raise; end if;
  end;
  begin
    perform public.transition_order_status(paid,'delivered',null,'fixture');
    raise exception 'Skipped transition';
  exception when raise_exception then if sqlerrm<>'ORDER_INVALID_TRANSITION' then raise; end if;
  end;
  if public.advance_order_status(paid,'preparing','out_for_delivery',null,'fixture') is not null then raise exception 'Stale form accepted'; end if;
  perform public.transition_order_status(paid,'confirmed',null,'fixture');
  perform public.transition_order_status(paid,'preparing',null,'fixture');
  perform public.transition_order_status(paid,'out_for_delivery',null,'fixture');
  perform public.transition_order_status(paid,'delivered',null,'fixture');
  perform public.record_order_refund(paid,'fixture');
  perform public.record_order_refund(paid,'fixture');
  if (select stock_qty from products where id=sku)<>7 then raise exception 'Refund adjusted stock'; end if;
  perform public.record_order_return(paid,'fixture');
  perform public.record_order_return(paid,'fixture');
  if (select stock_qty from products where id=sku)<>8 or (select status from orders where id=paid)<>'delivered' then
    raise exception 'Return repeated or changed delivered status';
  end if;
  delete from coupons where id=coupon;
  if (select is_active from coupons where id=coupon) is distinct from false or
     (select used_count from coupons where id=coupon)<>1 or
     (select coupon_id from orders where id=paid) is distinct from coupon then raise exception 'Coupon archive broke references'; end if;
  begin
    perform public.transition_order_status(held,'new',null,'fixture');
    raise exception 'Archived coupon restored';
  exception when raise_exception then if sqlerrm<>'ORDER_COUPON_CONFLICT' then raise; end if;
  end;
  delete from products where id=sku;
  if (select is_active from products where id=sku) is distinct from false then raise exception 'Legacy product deletion was not archived'; end if;

  insert into customers(name,phone,birthday,anniversary) values ('Leap','0591000139','2000-02-29','2000-03-02');
  state := public.upcoming_customer_occasions(1,1,'2026-02-27 22:30+00');
  if state->>'total'<>'2' or state#>>'{items,0,inDays}'<>'0' or state#>>'{items,0,kind}'<>'birthday' then
    raise exception 'Gaza midnight or February clamp: %',state;
  end if;
  state := public.upcoming_customer_occasions(2,1,'2028-02-28 22:30+00');
  if state#>>'{items,0,kind}'<>'anniversary' or state->>'page'<>'2' then raise exception 'Leap pagination: %',state; end if;

  if has_function_privilege('anon','public.upcoming_customer_occasions(integer,integer,timestamptz)','execute')
    or has_function_privilege('authenticated','public.record_order_refund(uuid,text)','execute') then
    raise exception 'Private RPC executable by a public role';
  end if;
end $$;

grant select,update on public.coupons,public.orders to service_role;
set local role service_role;
do $$
begin
  begin
    update public.coupons set used_count=0 where code='CORRECTION';
    raise exception 'Direct overwrite of coupon counters';
  exception when raise_exception then if sqlerrm<>'COUPON_COUNTERS_MANAGED' then raise; end if;
  end;
  begin
    update public.coupons set usage_limit=0 where code='CORRECTION';
    raise exception 'Coupon was reduced below committed uses';
  exception when raise_exception then if sqlerrm<>'COUPON_LIMIT_CONFLICT' then raise; end if;
  end;
  begin
    update public.orders set status='new' where customer_phone='0591000123' and status='delivered';
    raise exception 'Direct order status overwrite';
  exception when raise_exception then if sqlerrm<>'ORDER_LIFECYCLE_RPC_REQUIRED' then raise; end if;
  end;
end $$;
reset role;
rollback;
