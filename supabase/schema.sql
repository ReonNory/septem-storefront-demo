-- =============================================================================
-- Septem · Sanitized PostgreSQL / Supabase Security & Schema Showcase
-- =============================================================================
-- NOTE: The static portfolio demo runs entirely on a localStorage mock adapter
-- (src/lib/demoDb.ts). This file illustrates the production Postgres architecture:
--   1. Role-Based Access Control (admin > support > customer / booster) via RLS
--   2. Server-authoritative private pricing schema (shop_private.prices)
--   3. Atomic, replay-safe checkout RPC with price-change verification
--   4. Rolling rate limiting (5 new orders / 10 min / account)
--   5. SECURITY DEFINER trigger privilege hardening
-- =============================================================================

create schema if not exists shop_private;
revoke all on schema shop_private from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. Core tables
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  role text not null default 'customer' check (role in ('admin', 'support', 'customer', 'booster')),
  discord_id text,
  discord_username text not null default '',
  avatar_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, product_id)
);

create table if not exists public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_key text not null,
  product_id integer not null,
  product_name text not null,
  product_image text not null default '',
  tier_name text not null default '',
  addon_name text not null default '',
  zone_name text not null default '',
  unit_price numeric(10, 2) not null default 0,
  is_quote boolean not null default false,
  quantity integer not null check (quantity between 1 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, item_key)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_no text not null unique,
  user_id uuid not null references auth.users(id) on delete restrict,
  customer_email text not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'in_progress', 'completed', 'cancelled')),
  subtotal numeric(10, 2) not null default 0,
  has_quote_items boolean not null default false,
  character_name text not null,
  server_region text not null,
  discord_username text not null,
  customer_note text not null default '',
  staff_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id integer not null,
  product_name text not null,
  product_image text not null default '',
  tier_name text not null default '',
  addon_name text not null default '',
  zone_name text not null default '',
  unit_price numeric(10, 2) not null default 0 check (unit_price >= 0),
  is_quote boolean not null default false,
  price_confirmed boolean not null default false,
  quantity integer not null check (quantity between 1 and 99),
  created_at timestamptz not null default now()
);

-- Server-only authoritative price catalog (never readable/writable via PostgREST)
create table if not exists shop_private.prices (
  product_id integer not null,
  tier_name text not null default '',
  addon_name text not null default '',
  zone_name text not null default '',
  product_name text not null,
  unit_price numeric(10, 2) not null default 0,
  is_quote boolean not null default false,
  primary key (product_id, tier_name, addon_name, zone_name)
);

-- -----------------------------------------------------------------------------
-- 2. Security helper & trigger hardening
-- -----------------------------------------------------------------------------
create or replace function public.get_my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;
revoke execute on function public.get_my_role() from public, anon;
grant execute on function public.get_my_role() to authenticated;

-- SECURITY INVOKER so current_user is never mistakenly elevated to function owner
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.role is distinct from old.role then
    if public.get_my_role() is distinct from 'admin' then
      raise exception 'Only admins can modify user roles.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_role on public.profiles;
create trigger trg_protect_profile_role
  before update on public.profiles
  for each row execute function public.protect_profile_role();

-- Recalculate order subtotal whenever staff confirms a TBD quote item
create or replace function public.recalc_order_totals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid := coalesce(new.order_id, old.order_id);
begin
  update public.orders o
  set
    subtotal = coalesce((
      select sum(oi.unit_price * oi.quantity)
      from public.order_items oi
      where oi.order_id = v_order_id
        and (not oi.is_quote or oi.price_confirmed)
    ), 0),
    has_quote_items = exists (
      select 1 from public.order_items oi
      where oi.order_id = v_order_id
        and oi.is_quote and not oi.price_confirmed
    ),
    updated_at = now()
  where o.id = v_order_id;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_recalc_order_totals on public.order_items;
create trigger trg_recalc_order_totals
  after insert or update or delete on public.order_items
  for each row execute function public.recalc_order_totals();

-- Revoke direct RPC execution from internal trigger functions
revoke execute on function public.protect_profile_role() from public, anon, authenticated;
revoke execute on function public.recalc_order_totals() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Row-Level Security (RLS) + Column-Level Grants
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.favorites enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

-- Lock down default Supabase grants before granting minimum required columns
revoke all on public.profiles, public.favorites, public.cart_items, public.orders, public.order_items from public, anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, discord_username, role) on public.profiles to authenticated;

grant select, insert, delete on public.favorites to authenticated;
grant select, insert, update, delete on public.cart_items to authenticated;

-- Clients CANNOT insert orders or order_items directly — only via checkout_cart RPC
grant select on public.orders, public.order_items to authenticated;
grant update (status, staff_note) on public.orders to authenticated;
grant update (unit_price, price_confirmed) on public.order_items to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.get_my_role() = 'admin');
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.get_my_role() = 'admin');

create policy favorites_own on public.favorites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy cart_own on public.cart_items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy orders_select on public.orders for select to authenticated
  using (user_id = auth.uid() or public.get_my_role() in ('admin', 'support'));
create policy orders_staff_update on public.orders for update to authenticated
  using (public.get_my_role() in ('admin', 'support'));

create policy order_items_select on public.order_items for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = order_id and (o.user_id = auth.uid() or public.get_my_role() in ('admin', 'support'))
  ));
-- Only quote items may have their price edited by staff
create policy order_items_staff_quote_update on public.order_items for update to authenticated
  using (is_quote = true and public.get_my_role() in ('admin', 'support'))
  with check (is_quote = true and public.get_my_role() in ('admin', 'support'));

-- -----------------------------------------------------------------------------
-- 4. Atomic Checkout RPC (rate-limit + price check + cart consumption)
-- -----------------------------------------------------------------------------
-- In production, checkout_cart() executes in a single serializable transaction:
--   1. Verifies caller identity via auth.uid()
--   2. Enforces rolling rate limit (max 5 new orders per 10 minutes per user)
--   3. Locks submitted cart_items rows and checks ownership, option match, and qty
--   4. Compares expected_price / expected_quote against shop_private.prices
--      - Raises structured JSON `invalid_indexes` if any item was delisted
--      - Raises structured JSON `changes` so the UI asks for explicit re-confirmation
--   5. Inserts order + order_items snapshot and deletes only the submitted cart rows
--   6. Supports idempotent replay when a duplicate submission hits the same cart rows
