#!/usr/bin/env bash
# The CI job supplies a disposable Postgres service.
set -euo pipefail
run_sql() { psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }
category=$(run_sql -c "insert into categories(name_ar,slug) values ('Race','race') returning id")
stock=$(run_sql -c "insert into products(name_ar,slug,category_id,stock_qty,price) values ('Race','race-stock','$category',1,25) returning id")
ample=$(run_sql -c "insert into products(name_ar,slug,category_id,stock_qty,price) values ('Race','race-coupon','$category',20,25) returning id")
coupon=$(run_sql -c "insert into coupons(code,type,value,usage_limit) values ('RACE','fixed',5,1) returning id")

race() {
  local sku=$1 code=$2 discount=$3 coupon_sql=$4 key_prefix=$5
  local pids=() won=0 phone key i
  for i in {1..8}; do
    printf -v phone '05910000%02d' "$((key_prefix * 10 + i))"
    printf -v key '%040d' "$((key_prefix * 10 + i))"
    run_sql -c "select submit_checkout('$key',jsonb_build_object(
      'customerName','Fixture','customerPhone','$phone','fulfillment','pickup','paymentMethod','cash_on_delivery',
      'deliveryFee',0,'discount',$discount,'total',25-$discount,'subtotal',25,'couponCode',$code,
      'items',jsonb_build_array(jsonb_build_object('productId','$sku','nameAr','Race','price',25,'lineTotal',25,'quantity',1,'options','[]'::jsonb))),
      'Fixture','$phone',null,$coupon_sql)" >"$RUNNER_TEMP/race-$i.out" 2>"$RUNNER_TEMP/race-$i.err" &
    pids+=("$!")
  done
  for i in "${!pids[@]}"; do
    if wait "${pids[$i]}"; then won=$((won+1))
    else grep -q CHECKOUT_CONFLICT "$RUNNER_TEMP/race-$((i+1)).err"; fi
  done
  [[ "$won" == 1 ]]
}
race "$stock" null 0 null 1
race "$ample" "'RACE'" 5 "'$coupon'" 2
[[ $(run_sql -c "select concat(stock_qty,':',stock_reserved) from products where id='$stock'") == "1:1" ]]
[[ $(run_sql -c "select concat(used_count,':',reserved_count) from coupons where id='$coupon'") == "0:1" ]]
