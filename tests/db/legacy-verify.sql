begin;
do $$
declare entry uuid; available integer;
begin
  select id into strict entry from orders where customer_phone='0594000900';
  if (select stock_qty from products where slug='legacy-fixture') <> 1 then raise exception 'Legacy deduction changed'; end if;
  perform public.transition_order_status(entry,'confirmed',null,'admin:fixture');
  select available_qty into strict available from products where slug='legacy-fixture';
  if available <> 1 then raise exception 'Legacy approval deducted twice'; end if;
  perform public.transition_order_status(entry,'cancelled',null,'admin:fixture');
  if (select stock_qty from products where slug='legacy-fixture') <> 1 then raise exception 'Legacy cancellation invented a historical stock adjustment'; end if;
  select id into strict entry from orders where customer_phone='0594000901';
  perform public.transition_order_status(entry,'confirmed',null,'admin:fixture');
  perform public.transition_order_status(entry,'cancelled',null,'admin:fixture');
  begin
    perform public.transition_order_status(entry,'new',null,'admin:fixture');
    raise exception 'Missing historical SKU reused';
  exception when raise_exception then if sqlerrm<>'ORDER_STOCK_CONFLICT' then raise; end if;
  end;
  select id into strict entry from orders where customer_phone='0594000902';
  perform public.transition_order_status(entry,'cancelled',null,'admin:fixture');
  if (select stock_qty from products where slug='legacy-changed')<>1 then raise exception 'Mode-changed SKU restocked'; end if;
  select id into strict entry from orders where customer_phone='0594000905';
  perform public.transition_order_status(entry,'cancelled',null,'admin:fixture');
  if (select stock_qty from products where slug='legacy-made-finite')<>10 then raise exception 'Historically untracked SKU inflated'; end if;
  if not exists(select 1 from orders where customer_phone='0594000903' and status='delivered' and collected_at is not null)
    or not exists(select 1 from orders where customer_phone='0594000904' and status='cancelled' and collected_at is null) then
    raise exception 'Historical paid or cancelled order invalid';
  end if;
end $$;
rollback;
