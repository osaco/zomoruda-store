#!/usr/bin/env bash
# Run against the disposable CI database only.
set -euo pipefail
sql() { psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }
category=$(sql -c "insert into categories(name_ar,slug) values ('Expiry','expiry-race') returning id")
sku=$(sql -c "insert into products(name_ar,slug,category_id,stock_qty,price) values ('Expiry','expiry-race','$category',3,25) returning id")
id=$(sql -c "select submit_checkout(repeat('w',43),jsonb_build_object(
  'customerName','Race','customerPhone','0591000160','fulfillment','pickup','paymentMethod','bank_transfer',
  'deliveryFee',0,'discount',0,'total',25,'subtotal',25,
  'items',jsonb_build_array(jsonb_build_object('productId','$sku','price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb))),
  'Race','0591000160',null,null)")
sql -c "update orders set created_at=now()-interval '3 days' where id='$id'"
sql -c "begin; select record_order_payment('$id','fixture'); select pg_advisory_xact_lock(92133); select pg_sleep(3); commit" &
writer=$!
for attempt in {1..30}; do
  if [[ $(sql -c "select count(*) from pg_locks where locktype='advisory' and objid=92133 and granted") == 1 ]]; then break; fi
  sleep 0.1
done
[[ $attempt -lt 30 ]]
[[ $(sql -c "select expire_held_orders()") == 0 ]]
wait "$writer"
[[ $(sql -c "select expire_held_orders()") == 0 ]]
[[ $(sql -c "select status from orders where id='$id' and collected_at is not null") == new ]]
