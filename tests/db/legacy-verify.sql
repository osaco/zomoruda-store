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
  if (select stock_qty from products where slug='legacy-fixture') <> 2 then raise exception 'Legacy cancellation did not restore'; end if;
end $$;
rollback;
