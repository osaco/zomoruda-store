-- The admin panel uses role-checked server actions and a server-side service key.
-- Keep public catalog reads, and require that all lifecycle writes go through the server.
revoke insert, update, delete, truncate on table
  public.products, public.product_images, public.product_occasions, public.product_options,
  public.categories, public.occasions, public.banners, public.delivery_zones
  from public, anon, authenticated;

grant select on table
  public.products, public.product_images, public.product_occasions, public.product_options,
  public.categories, public.occasions, public.banners, public.delivery_zones
  to anon, authenticated;

revoke select, insert, update, delete, truncate on table
  public.orders, public.order_status_history, public.customers, public.coupons, public.settings
  from public, anon, authenticated;
