alter table public.orders add column refunded_at timestamptz, add column returned_at timestamptz;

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
  if p_status is null then raise exception 'ORDER_INVALID_TRANSITION'; end if;
  if p_by='customer' and not (existing.status='new' and p_status='confirmed') then
    raise exception 'ORDER_INVALID_TRANSITION';
  end if;
  if p_by='system' and p_status<>'cancelled' then raise exception 'ORDER_INVALID_TRANSITION'; end if;
  if existing.status<>p_status and not (
    (existing.status='new' and p_status in ('confirmed','cancelled')) or
    (existing.status='confirmed' and p_status in ('preparing','cancelled')) or
    (existing.status='preparing' and p_status in ('out_for_delivery','cancelled')) or
    (existing.status='out_for_delivery' and p_status in ('delivered','cancelled')) or
    (existing.status='cancelled' and p_status='new' and p_by is distinct from 'system')
  ) then raise exception 'ORDER_INVALID_TRANSITION'; end if;
  if p_status='cancelled' and existing.status<>'cancelled' and existing.collected_at is not null and
      (p_by='system' or existing.refunded_at is null) then raise exception 'ORDER_PAYMENT_CONFLICT'; end if;
  if existing.status='cancelled' and p_status='new' and existing.collected_at is not null then
    raise exception 'ORDER_PAYMENT_CONFLICT';
  end if;
  if existing.inventory_state='legacy' and existing.status='cancelled' and p_status='new' then
    raise exception 'ORDER_STOCK_CONFLICT';
  end if;
  -- Old snapshots do not record what was actually debited. Reconcile their stock manually.
  target := case when p_status='cancelled' and existing.inventory_state='legacy' then 'legacy'
    when p_status='cancelled' then 'released'
    when existing.inventory_state='legacy' and existing.status <> 'cancelled' then 'legacy'
    when existing.inventory_state='approved' then 'approved'
    when p_status<>'new' and p_by is distinct from 'customer' then 'approved'
    else 'held' end;
  if existing.status=p_status and existing.inventory_state=target then return p_id; end if;

  for line in select * from private.order_stock where order_id=p_id order by product_id loop
    select * into sku from public.products where id=line.product_id for update;
    if not found then
      if target='released' or existing.inventory_state='legacy' then continue; end if;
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
    elsif existing.inventory_state='approved' and target='released' and line.finite_stock and sku.availability<>'made_to_order' then
      update public.products set stock_qty=stock_qty+line.quantity where id=sku.id;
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
  if existing.status='cancelled' and p_status<>'cancelled' and existing.coupon_code is not null and existing.coupon_id is null then
    raise exception 'ORDER_COUPON_CONFLICT';
  end if;
  if existing.coupon_id is not null then
    select * into coupon from public.coupons where id=existing.coupon_id for update;
    if existing.status='cancelled' and p_status<>'cancelled' and
       (not coupon.is_active or coupon.starts_at>now() or coupon.ends_at<now() or
        coupon.used_count+coupon.reserved_count>=coupon.usage_limit) then raise exception 'ORDER_COUPON_CONFLICT'; end if;
    update public.coupons set used_count=used_count+completes::integer-was_complete::integer,
      reserved_count=reserved_count+opens::integer-was_open::integer where id=coupon.id
      and (opens is distinct from was_open or completes is distinct from was_complete);
  end if;

  captured := case when completes and existing.payment_method='cash_on_delivery' then coalesce(existing.collected_at,now())
    else existing.collected_at end;
  if existing.customer_id is not null and completes is distinct from was_complete then
    update public.customers set orders_count=orders_count+completes::integer-was_complete::integer,
      total_spent=total_spent +
       (case when completes and captured is not null and existing.refunded_at is null then existing.total else 0 end) -
       (case when was_complete and existing.collected_at is not null and existing.refunded_at is null then existing.total else 0 end)
      where id=existing.customer_id;
  end if;

  update public.orders set status=p_status, inventory_state=target,
    completed_at=case when completes then coalesce(existing.completed_at,now()) end, collected_at=captured where id=p_id;
  if existing.status<>p_status then
    insert into public.order_status_history(order_id,status,note,created_by) values(p_id,p_status,p_note,p_by);
  end if;
  insert into private.store_audit(actor,action,target,details) values
    (coalesce(p_by,'system'),'order_transition',p_id,
     jsonb_build_object('from',existing.status,'to',p_status,'inventory',target,
       'stockReconciliationRequired',existing.inventory_state='legacy' and p_status='cancelled'));
  return p_id;
end $$;


-- A refund is a financial event. Receiving returned merchandise is a separate physical event.
create function public.record_order_refund(p_id uuid, p_by text)
returns uuid language plpgsql security definer set search_path='' as $$
declare existing public.orders%rowtype;
begin
  select * into existing from public.orders where id=p_id for update;
  if not found or existing.collected_at is null then return null; end if;
  if existing.refunded_at is not null then return p_id; end if;
  update public.orders set refunded_at=now() where id=p_id;
  if existing.status='delivered' then
    update public.customers set total_spent=greatest(0,total_spent-existing.total) where id=existing.customer_id;
  end if;
  insert into private.store_audit(actor,action,target) values(p_by,'full_refund_recorded',p_id);
  return p_id;
end $$;

create function public.record_order_return(p_id uuid, p_by text)
returns uuid language plpgsql security definer set search_path='' as $$
declare existing public.orders%rowtype;
begin
  select * into existing from public.orders where id=p_id for update;
  if not found or existing.status<>'delivered' then return null; end if;
  if existing.returned_at is not null then return p_id; end if;
  if existing.inventory_state<>'legacy' then
    perform p.id from public.products p join private.order_stock st on st.product_id=p.id
      where st.order_id=p_id order by p.id for update of p;
    update public.products p set stock_qty=p.stock_qty+st.quantity
    from private.order_stock st where st.order_id=p_id and st.product_id=p.id
      and st.finite_stock and p.availability<>'made_to_order';
  end if;
  update public.orders set returned_at=now() where id=p_id;
  insert into private.store_audit(actor,action,target,details) values(p_by,'full_return_received',p_id,
    jsonb_build_object('stockReconciliationRequired',existing.inventory_state='legacy'));
  return p_id;
end $$;
revoke all on function public.record_order_refund(uuid,text),public.record_order_return(uuid,text) from public,anon,authenticated;
grant execute on function public.record_order_refund(uuid,text),public.record_order_return(uuid,text) to service_role;

-- Both existing entry points reuse payment checks and the same lock order.
-- Never wait on inventory or coupon locks while holding locks for a whole batch.
create function private.expire_unpaid_order_batch(p_holds boolean, p_now timestamptz, p_limit integer)
returns integer language plpgsql set search_path='' as $$
declare
  local_now timestamp := p_now at time zone 'Asia/Gaza';
  entry record;
  affected integer := 0;
begin
  if not p_holds and (extract(isodow from local_now) not in (1,2,3,4,6) or extract(hour from local_now)<20) then return 0; end if;
  if not pg_try_advisory_xact_lock(86228412) then return 0; end if;
  for entry in
    select id,coupon_id from public.orders where collected_at is null and status in ('new','confirmed')
      and (case when p_holds then inventory_state='held' and created_at<p_now-interval '2 days'
        else status='new' and created_at < ((date_trunc('day',local_now)+interval '10 hours') at time zone 'Asia/Gaza')
      end)
    order by created_at,id limit greatest(1,least(p_limit,100)) for update skip locked
  loop
    begin
      perform p.id from public.products p join private.order_stock st on st.product_id=p.id
        where st.order_id=entry.id order by p.id for update of p nowait;
      if entry.coupon_id is not null then
        perform c.id from public.coupons c where c.id=entry.coupon_id for update nowait;
      end if;
      perform public.transition_order_status(entry.id,'cancelled','انتهت مهلة اعتماد الطلب','system');
      affected := affected+1;
    exception when lock_not_available or deadlock_detected then
      -- The next scheduler run retries this order. Its original reservation stays intact.
      null;
    end;
  end loop;
  return affected;
end $$;
revoke all on function private.expire_unpaid_order_batch(boolean,timestamptz,integer) from public,anon,authenticated,service_role;

create or replace function public.expire_unconfirmed_orders()
returns integer language sql security definer set search_path='' as $$
  select private.expire_unpaid_order_batch(false,now(),100)
$$;
create or replace function public.expire_held_orders()
returns integer language sql security definer set search_path='' as $$
  select private.expire_unpaid_order_batch(true,now(),100)
$$;
create index orders_unpaid_expiry_idx on public.orders(created_at,id)
where collected_at is null and status in ('new','confirmed');

-- Old app builds used DELETE. Preserve the referenced row and the existing RPC contract.
create function private.archive_from_legacy_delete()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='coupons' then update public.coupons set is_active=false where id=old.id;
  else update public.products set is_active=false where id=old.id; end if;
  insert into private.store_audit(actor,action,target) values('legacy-api',tg_table_name||'_archived',old.id);
  return null;
end $$;
create trigger archive_coupons_before_delete before delete on public.coupons
for each row execute function private.archive_from_legacy_delete();
create trigger archive_products_before_delete before delete on public.products
for each row execute function private.archive_from_legacy_delete();

create function private.guard_coupon_edit()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if (new.used_count,new.reserved_count) is distinct from (old.used_count,old.reserved_count) and
       current_user in ('service_role','authenticated','anon') then raise exception 'COUPON_COUNTERS_MANAGED'; end if;
    if new.code is distinct from old.code and
      (old.used_count+old.reserved_count>0 or exists(select 1 from public.orders where coupon_id=old.id)) then
      raise exception 'COUPON_CODE_IN_USE';
    end if;
  elsif new.used_count<>0 or new.reserved_count<>0 then
    raise exception 'COUPON_COUNTERS_MANAGED';
  end if;
  if new.usage_limit is not null and new.usage_limit<new.used_count+new.reserved_count and
    (tg_op='INSERT' or new.usage_limit is distinct from old.usage_limit or
      new.used_count+new.reserved_count>old.used_count+old.reserved_count) then
    raise exception 'COUPON_LIMIT_CONFLICT';
  end if;
  return new;
end $$;
create trigger guard_coupon_edit before insert or update on public.coupons
for each row execute function private.guard_coupon_edit();

-- The API roles must use the transition, payment and checkout procedures.
create function private.require_order_lifecycle_rpc() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user in ('service_role','authenticated','anon') and
    (old.status,old.inventory_state,old.collected_at,old.completed_at,old.refunded_at,old.returned_at,old.coupon_id)
      is distinct from
    (new.status,new.inventory_state,new.collected_at,new.completed_at,new.refunded_at,new.returned_at,new.coupon_id)
  then raise exception 'ORDER_LIFECYCLE_RPC_REQUIRED'; end if;
  return new;
end $$;
create trigger require_order_lifecycle_rpc before update on public.orders
for each row execute function private.require_order_lifecycle_rpc();
