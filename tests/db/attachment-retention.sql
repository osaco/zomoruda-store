-- Use only the disposable Storage schema in tests/db/bootstrap.sql.
begin;
grant select on public.orders, public.order_status_history to service_role;

insert into storage.objects (bucket_id, name, created_at) values
  ('uploads', 'photos/draft/orphan.webp', now() - interval '4 days'),
  ('uploads', 'photos/draft/fresh.webp', now() - interval '2 days'),
  ('uploads', 'photos/draft/pending.webp', now() - interval '100 days'),
  ('uploads', 'receipts/draft/retained.webp', now() - interval '100 days'),
  ('uploads', 'receipts/draft/expired.webp', now() - interval '100 days'),
  ('products', 'photos/draft/catalog.webp', now() - interval '100 days');

insert into public.orders (customer_name, customer_phone, items, subtotal, total,
  fulfillment, payment_method, status, receipt_path)
values ('Fixture', 'fixture-retention', '[{"photoPath":"photos/draft/pending.webp"}]', 25, 25,
    'pickup', 'bank_transfer', 'new', null),
  ('Fixture', 'fixture-retention', '[]', 25, 25,
    'pickup', 'bank_transfer', 'delivered', 'receipts/draft/retained.webp'),
  ('Fixture', 'fixture-retention', '[]', 25, 25,
    'pickup', 'bank_transfer', 'cancelled', 'receipts/draft/expired.webp');

insert into public.order_status_history (order_id, status, created_at)
select id, status, now() - case when status = 'delivered' then interval '89 days' else interval '91 days' end
from public.orders where customer_phone = 'fixture-retention' and status in ('delivered','cancelled');

set local role service_role;
do $$
begin
  if (select array_agg(path order by path) from public.unclaimed_uploads()) is distinct from
     array['photos/draft/orphan.webp', 'receipts/draft/expired.webp'] then
    raise exception 'Attachment cleanup did not preserve active, recent and public files';
  end if;
end $$;
rollback;
