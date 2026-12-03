-- psql -v old_prefix=https://PROJECT.supabase.co/storage/v1/object/public/products/ -v new_prefix=https://media.example/legacy/ -f scripts/switch-catalog-media.sql
-- Run only after checking the complete copy and serving the new media origin in staging.
\set ON_ERROR_STOP on
begin;
select set_config('zm.old_prefix', :'old_prefix',true);
select set_config('zm.new_prefix', :'new_prefix',true);
do $$
declare
  source text := current_setting('zm.old_prefix');
  target text := current_setting('zm.new_prefix');
  storage_pattern text := '^https://[^/@?#]+/storage/v1/object/public/products/$';
  legacy_pattern text := '^https://[^/@?#]+/legacy/$';
begin
  if not ((source ~ storage_pattern and target ~ legacy_pattern) or
          (source ~ legacy_pattern and target ~ storage_pattern)) then
    raise exception 'Expected a Supabase products prefix and an R2 legacy prefix, both HTTPS and ending in /';
  end if;
end $$;
create or replace function pg_temp.media_url(value text) returns text language sql stable as $$
  select current_setting('zm.new_prefix') || substr(value,length(current_setting('zm.old_prefix'))+1)
$$;
update public.product_images set url=pg_temp.media_url(url)
  where starts_with(url,current_setting('zm.old_prefix'));
update public.categories set image_url=pg_temp.media_url(image_url)
  where starts_with(image_url,current_setting('zm.old_prefix'));
update public.banners set image_url=pg_temp.media_url(image_url)
  where starts_with(image_url,current_setting('zm.old_prefix'));
update public.settings set value=pg_temp.media_url(value)
  where key in ('home_hero_image','home_box_image') and starts_with(value,current_setting('zm.old_prefix'));
commit;
