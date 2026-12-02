-- Disposable PostgreSQL only. Model the managed Supabase objects used by the migrations.
create role anon;
create role authenticated;
create role service_role bypassrls;
create extension if not exists pgcrypto;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as 'select null::uuid';
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean);
create table storage.objects(bucket_id text, name text, metadata jsonb, created_at timestamptz default now(), primary key(bucket_id,name));
grant usage on schema storage to service_role;
grant select on storage.objects to service_role;
