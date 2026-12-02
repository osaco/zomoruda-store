-- Inventory only. Open carts and historical backups can also reference these objects.
with refs(url) as (
  select url from public.product_images union all select image_url from public.categories
  union all select image_url from public.occasions union all select image_url from public.banners
  union all select value from public.settings where key in ('home_hero_image','home_box_image')
  union all select item->>'imageUrl' from public.orders cross join lateral jsonb_array_elements(items) item
), objects as (
  select name, created_at, (metadata->>'size')::bigint as bytes,
         regexp_replace(name,'/(small|medium)[.]','/large.') as original
  from storage.objects where bucket_id='products'
)
select name, bytes, created_at,
       exists(select 1 from refs where right(url,length(original)+1)='/'||original) as has_application_reference
from objects order by created_at, name;
