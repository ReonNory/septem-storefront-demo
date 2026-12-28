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

-- Lock the acting admin when changing roles, or a surviving admin on deletion.
-- The trigger needs visibility across profiles even for auth.users cascades.
-- Identity comes from auth.uid(), never from the function owner.
-- Bootstrap the first admin via trusted seed INSERTs (see the isolated test fixture).
-- Later changes use change_profile_role with an authenticated admin and a reason.
-- Accountless repairs need a separate audited workflow.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    if old.role = 'admin' then
      perform 1 from public.profiles
        where role = 'admin' and id <> old.id
        order by id limit 1 for update;
      if not found then
        raise exception 'Cannot remove the last admin.' using errcode = '23514';
      end if;
    end if;
    return old;
  end if;

  if new.role is distinct from old.role then
    perform 1 from public.profiles
      where id = auth.uid() and role = 'admin' for update;
    if not found then
      raise exception 'Only admins can modify user roles.' using errcode = '42501';
    end if;
    -- The acting admin must remain an admin, so a demotion always leaves one.
    if old.id = auth.uid() then
      raise exception 'Admins cannot change their own role.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_role on public.profiles;
create trigger trg_protect_profile_role
  before update of role or delete on public.profiles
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
-- RLS filters rows. Keep internal notes out of the shared column grant as well.
grant select (id, order_no, user_id, customer_email, status, subtotal, has_quote_items,
  character_name, server_region, discord_username, customer_note, created_at, updated_at)
  on public.orders to authenticated;
grant select on public.order_items to authenticated;

create or replace function public.read_staff_note(p_order_id uuid)
returns text language plpgsql stable security definer
set search_path = pg_catalog
as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'support') then
    raise exception 'Staff only' using errcode = '42501';
  end if;
  return (select staff_note from public.orders where id = p_order_id);
end;
$$;
revoke execute on function public.read_staff_note(uuid) from public, anon;
grant execute on function public.read_staff_note(uuid) to authenticated;
grant update (status, staff_note) on public.orders to authenticated;
revoke update (unit_price, price_confirmed) on public.order_items from authenticated;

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
-- -----------------------------------------------------------------------------
-- 4. Atomic Checkout RPC (rate-limit + price check + cart consumption)
-- -----------------------------------------------------------------------------
-- Run as one statement in a READ COMMITTED transaction. A retry with the
-- same cart IDs and payload (in any line order) returns the original order.
create table if not exists shop_private.checkout_requests (
  order_id uuid primary key references public.orders(id) on delete cascade,
  user_id uuid not null,
  payload jsonb not null
);
create index if not exists checkout_requests_user on shop_private.checkout_requests(user_id);
create index if not exists orders_user_created on public.orders(user_id, created_at);

create or replace function public.checkout_cart(
  p_lines jsonb, p_character text, p_region text, p_discord text, p_note text default ''
) returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  actor uuid := auth.uid();
  email_address text;
  request_body jsonb;
  order_key uuid;
  cart public.cart_items%rowtype;
  price shop_private.prices%rowtype;
  line jsonb;
  idx integer;
  ids uuid[] := '{}';
  invalid_indexes jsonb := '[]';
  changes jsonb := '[]';
  affected integer;
begin
  if actor is null then
    raise exception 'Customer required' using errcode = '42501';
  end if;
  -- Under READ COMMITTED, a waiting checkout's subsequent lookup sees the
  -- first transaction's commit. Rollback releases the lock without a replay row.
  -- Keep the lookup in a separate statement after this per-customer lock.
  perform pg_advisory_xact_lock(hashtextextended('checkout:' || actor::text, 0));
  select email into email_address from public.profiles
    where id = actor and role = 'customer' for share;
  if not found then
    raise exception 'Customer required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or
     nullif(trim(p_character),'') is null or nullif(trim(p_region),'') is null or
     nullif(trim(p_discord),'') is null or p_note is null then
    raise exception 'Invalid checkout details' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) = 0 then
    raise exception 'Empty cart' using errcode = '22023';
  end if;
  -- A retry must resend the original cart row IDs and checkout fields.
  -- Sorting ignores line order. A fresh cart row ID represents a new purchase.
  select jsonb_build_array(p_character,p_region,p_discord,p_note,jsonb_agg(value order by value))
    into request_body from jsonb_array_elements(p_lines);
  select order_id into order_key from shop_private.checkout_requests
    where user_id = actor and payload = request_body;
  if found then
    return jsonb_build_object('order_id',order_key);
  end if;
  if (select count(*) from public.orders where user_id = actor
      and created_at > clock_timestamp() - interval '10 minutes') >= 5 then
    raise exception 'Order rate limit exceeded';
  end if;

  -- Validate the selected options, then lock the authoritative catalog entries.
  -- Error positions are zero-based and refer to the caller's original order.
  for line, idx in select value, ordinality - 1 from jsonb_array_elements(p_lines) with ordinality loop
    select * into cart from public.cart_items
      where user_id = actor and id = (line->>'id')::uuid for update;
    if not found or cart.id = any(ids) or not (line @> jsonb_build_object(
      'product_id',cart.product_id,'tier_name',cart.tier_name,'zone_name',cart.zone_name,
      'addon_name',cart.addon_name,'quantity',cart.quantity)) then
      raise exception 'Invalid cart selection' using errcode = '22023';
    end if;
    ids := array_append(ids,cart.id);
    select * into price from shop_private.prices
      where product_id = cart.product_id and tier_name = cart.tier_name
        and addon_name = cart.addon_name and zone_name = cart.zone_name for share;
    if not found then
      invalid_indexes := invalid_indexes || to_jsonb(idx);
    elsif line->'expected_price' is distinct from to_jsonb(price.unit_price)
       or line->'expected_quote' is distinct from to_jsonb(price.is_quote) then
      changes := changes || jsonb_build_object('index',idx,'unit_price',price.unit_price,'is_quote',price.is_quote);
    end if;
  end loop;
  if invalid_indexes <> '[]' or changes <> '[]' then
    return jsonb_build_object('invalid_indexes',invalid_indexes,'changes',changes);
  end if;

  insert into public.orders(order_no,user_id,customer_email,character_name,server_region,discord_username,customer_note)
    values ('SP-' || gen_random_uuid()::text,actor,email_address,p_character,p_region,p_discord,p_note)
    returning id into order_key;
  insert into public.order_items(order_id,product_id,product_name,tier_name,addon_name,zone_name,
    unit_price,is_quote,price_confirmed,quantity)
    select order_key,c.product_id,p.product_name,c.tier_name,c.addon_name,c.zone_name,
      p.unit_price,p.is_quote,not p.is_quote,c.quantity
    from public.cart_items c join shop_private.prices p using(product_id,tier_name,addon_name,zone_name)
    where c.user_id = actor and c.id = any(ids);
  get diagnostics affected = row_count;
  if affected <> cardinality(ids) then raise exception 'Incomplete order'; end if;
  insert into shop_private.checkout_requests values(order_key,actor,request_body);
  delete from public.cart_items where user_id = actor and id = any(ids);
  get diagnostics affected = row_count;
  if affected <> cardinality(ids) then raise exception 'Incomplete cart removal'; end if;
  return jsonb_build_object('order_id',order_key);
end;
$$;
revoke execute on function public.checkout_cart(jsonb,text,text,text,text) from public, anon;
grant execute on function public.checkout_cart(jsonb,text,text,text,text) to authenticated;

-- 5. Whole-order quote revisions. Expose only the version on the shared order.
alter table public.orders add column if not exists quote_version integer not null default 0;
alter table public.orders add column if not exists accepted_version integer;
alter table public.orders add column if not exists accepted_at timestamptz;
grant select (quote_version,accepted_version,accepted_at) on public.orders to authenticated;

create table if not exists shop_private.quote_revisions (
  order_id uuid not null references public.orders(id),
  version integer not null check (version > 0),
  actor_id uuid not null,
  actor_role text not null check (actor_role in ('admin','support')),
  created_at timestamptz not null default clock_timestamp(),
  baseline numeric(10,2),
  before_lines jsonb not null,
  after_lines jsonb not null,
  zero_note text not null,
  primary key (order_id,version)
);

create or replace function public.publish_quote(
  p_order uuid, p_expected integer, p_lines jsonb, p_zero_note text default ''
) returns integer language plpgsql security definer set search_path = pg_catalog
as $$
declare
  actor_role_now text;
  parent public.orders%rowtype;
  item public.order_items%rowtype;
  baseline_price numeric;
  previous jsonb := '{}';
  before_map jsonb := '{}';
  after_map jsonb := '{}';
  submitted jsonb;
  snapshot jsonb;
  row_key text;
  old_cents bigint;
  cents numeric;
  reason text;
  note text;
  changed boolean := false;
  total numeric := 0;
  has_tbd boolean := false;
begin
  select role into actor_role_now from public.profiles where id = auth.uid() for share;
  if not found or actor_role_now not in ('admin','support') then
    raise exception 'Staff required' using errcode = '42501';
  end if;
  select * into parent from public.orders where id = p_order for update;
  if not found or parent.status <> 'pending' or parent.accepted_version is not null then
    raise exception 'Missing or locked order' using errcode = '23514';
  end if;
  if parent.quote_version is distinct from p_expected then
    raise exception 'Stale quote. Reload before editing.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Expected quote array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) <>
     (select count(*) from public.order_items where order_id = p_order) then
    raise exception 'Submit the entire order' using errcode = '22023';
  end if;

  if p_expected = 0 then
    baseline_price := case when not parent.has_quote_items then parent.subtotal end;
  else
    select baseline, after_lines into strict baseline_price, previous
      from shop_private.quote_revisions where order_id = p_order and version = p_expected;
  end if;

  for item in select * from public.order_items where order_id = p_order order by id loop
    row_key := item.id::text;
    select value into submitted from jsonb_array_elements(p_lines) where value->>'id' = row_key;
    if not found or not (submitted ? 'cents') or jsonb_typeof(submitted->'cents') not in ('number','null') then
      raise exception 'Invalid or missing quote line' using errcode = '22023';
    end if;
    old_cents := case when not item.is_quote or item.price_confirmed then (item.unit_price * 100)::bigint end;
    cents := (submitted->>'cents')::numeric;
    if (cents is null and old_cents is not null) or cents < 0 or cents <> trunc(cents) or cents > 9999999999 then
      raise exception 'Invalid unit price' using errcode = '22023';
    end if;
    snapshot := coalesce(previous->row_key, (to_jsonb(item) - 'unit_price') || jsonb_build_object('cents', old_cents));
    before_map := before_map || jsonb_build_object(row_key,snapshot);
    has_tbd := has_tbd or cents is null;
    total := total + coalesce(cents,0) * item.quantity;
    if cents is distinct from old_cents then
      changed := true;
      reason := submitted->>'reason';
      note := regexp_replace(coalesce(submitted->>'note',''), '^[[:space:]]+|[[:space:]]+$','','g');
      if reason not in ('Negotiated Price','Other') or
         (reason is null and (old_cents is not null or cents = 0)) or
         (reason = 'Other' and (jsonb_typeof(submitted->'note') <> 'string' or note = '')) then
        raise exception 'Invalid or missing adjustment reason' using errcode = '22023';
      end if;
      snapshot := snapshot || jsonb_build_object('cents', cents, 'price_confirmed',true,
        'reason',reason,'note',case when reason = 'Other' then note else '' end);
    end if;
    after_map := after_map || jsonb_build_object(row_key,snapshot);
  end loop;

  if total > 9999999999 or (not changed and not (p_expected = 0 and total = 0 and not has_tbd)) then
    raise exception 'Invalid total or unchanged quote' using errcode = '22023';
  end if;
  if not has_tbd and total = 0 and coalesce(p_zero_note,'') !~ '[^[:space:]]' then
    raise exception 'Explain the zero total' using errcode = '22023';
  end if;

  update public.order_items i set unit_price = (after_map->i.id::text->>'cents')::numeric / 100,
    price_confirmed = true
    where order_id = p_order and before_map->i.id::text is distinct from after_map->i.id::text;
  insert into shop_private.quote_revisions
    (order_id,version,actor_id,actor_role,baseline,before_lines,after_lines,zero_note)
    values (p_order,p_expected+1,auth.uid(),actor_role_now,baseline_price,before_map,after_map,
      case when not has_tbd and total = 0 then trim(p_zero_note) else '' end);
  update public.orders set quote_version = p_expected+1 where id = p_order;
  return p_expected+1;
end;
$$;
revoke execute on function public.publish_quote(uuid,integer,jsonb,text) from public,anon;
grant execute on function public.publish_quote(uuid,integer,jsonb,text) to authenticated;

create table if not exists shop_private.zero_approvals (
  order_id uuid not null,
  version integer not null,
  actor_id uuid not null,
  self_review boolean not null,
  note text not null,
  approved_at timestamptz not null default clock_timestamp(),
  primary key (order_id,version),
  foreign key (order_id,version) references shop_private.quote_revisions(order_id,version)
);

create or replace function public.approve_zero(p_order uuid, p_expected integer, p_note text default '')
returns void language plpgsql security definer set search_path = pg_catalog
as $$
declare
  parent public.orders%rowtype;
  author uuid;
begin
  perform 1 from public.profiles where id = auth.uid() and role = 'admin' for share;
  if not found then raise exception 'Admin required' using errcode = '42501'; end if;
  select * into parent from public.orders where id = p_order for update;
  if not found or parent.status <> 'pending' or parent.accepted_version is not null
     or parent.quote_version is distinct from p_expected or parent.has_quote_items or parent.subtotal <> 0 then
    raise exception 'Stale or ineligible approval';
  end if;
  select actor_id into author from shop_private.quote_revisions
    where order_id = p_order and version = p_expected and zero_note <> '';
  if not found then raise exception 'No zero quote'; end if;
  if author = auth.uid() and coalesce(p_note,'') !~ '[^[:space:]]' then
    raise exception 'Self-approval requires an explanation';
  end if;
  insert into shop_private.zero_approvals(order_id,version,actor_id,self_review,note)
    values (p_order,p_expected,auth.uid(),author = auth.uid(),trim(coalesce(p_note,'')));
end;
$$;
revoke execute on function public.approve_zero(uuid,integer,text) from public,anon;
grant execute on function public.approve_zero(uuid,integer,text) to authenticated;

create or replace function public.accept_quote(p_order uuid, p_expected integer)
returns void language plpgsql security definer set search_path = pg_catalog
as $$
declare
  parent public.orders%rowtype;
begin
  perform 1 from public.profiles where id = auth.uid() and role = 'customer' for share;
  if not found then raise exception 'Customer required' using errcode = '42501'; end if;
  select * into parent from public.orders where id = p_order and user_id = auth.uid() for update;
  if not found then raise exception 'Owner required' using errcode = '42501'; end if;
  if parent.quote_version is distinct from p_expected then raise exception 'Stale quote'; end if;
  if parent.status <> 'pending' or parent.accepted_version is not null or parent.has_quote_items
     or (parent.subtotal = 0 and not exists (
       select 1 from shop_private.zero_approvals where order_id = p_order and version = p_expected
     )) then
    raise exception 'Quote not ready or locked';
  end if;
  update public.orders set accepted_version = p_expected, accepted_at = clock_timestamp()
    where id = p_order;
end;
$$;
revoke execute on function public.accept_quote(uuid,integer) from public,anon;
grant execute on function public.accept_quote(uuid,integer) to authenticated;


-- 6. Order transitions. Staff permissions alone do not authorize skipping steps.
create or replace function public.guard_order_transition()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if new.status = old.status then
    return new; -- Includes notes on a closed order.
  end if;

  if new.status = 'cancelled' and old.status in ('pending','paid','in_progress') then
    return new;
  end if;

  if not old.has_quote_items and old.subtotal = 0
     and old.accepted_version = old.quote_version
     and exists (select 1 from shop_private.zero_approvals
                 where order_id = old.id and version = old.quote_version)
     and ((old.status = 'pending' and new.status = 'in_progress')
       or (old.status = 'in_progress' and new.status = 'completed')) then
    return new;
  end if;

  if not old.has_quote_items and old.subtotal > 0 then
    -- A priced TBD line alone is not proof of customer acceptance.
    -- Quote and exempt paths require the versioned confirmation workflow.
    if old.status = 'pending' and new.status = 'paid'
       and exists (select 1 from public.order_items where order_id = old.id)
    then
      if old.accepted_version = old.quote_version then return new; end if;
      -- Unconfirmed fixed prices may proceed only at or below the original total.
      if not exists (select 1 from public.order_items where order_id = old.id and is_quote) then
        if old.quote_version = 0 or exists (
          select 1 from shop_private.quote_revisions r
          where r.order_id = old.id and r.version = old.quote_version and old.subtotal <= r.baseline
        ) then
          return new;
        end if;
      end if;
    end if;
    if (old.status = 'paid' and new.status = 'in_progress')
       or (old.status = 'in_progress' and new.status = 'completed') then
      return new;
    end if;
  end if;

  raise exception 'Invalid order transition: % -> %', old.status, new.status
    using errcode = '23514';
end;
$$;
revoke execute on function public.guard_order_transition() from public, anon, authenticated;
drop trigger if exists trg_guard_order_transition on public.orders;
create trigger trg_guard_order_transition before update of status on public.orders
  for each row execute function public.guard_order_transition();

-- Serialize item changes with the parent status change, including direct SQL writes.
create or replace function public.guard_order_items()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
declare
  parent_id uuid;
  parent_status text;
begin
  if tg_op = 'UPDATE' and old.order_id <> new.order_id then
    raise exception 'Cannot move order items' using errcode = '23514';
  end if;
  parent_id := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  select case when accepted_version is null then status else 'locked' end into parent_status from public.orders where id = parent_id for update;
  if parent_status <> 'pending' then
    raise exception 'Order items are locked' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke execute on function public.guard_order_items() from public, anon, authenticated;
drop trigger if exists trg_guard_order_items on public.order_items;
create trigger trg_guard_order_items before insert or update or delete on public.order_items
  for each row execute function public.guard_order_items();

-- 7. Audit history for the public demo. No foreign keys to mutable identities.
create table if not exists shop_private.audit_logs (
  event_id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  actor_name text not null,
  actor_role text not null,
  action text not null,
  order_id uuid,
  order_no text,
  subject_id text not null,
  before_data jsonb,
  after_data jsonb not null,
  reason text not null default '',
  internal_note text not null default ''
);
create index if not exists audit_order_events on shop_private.audit_logs(order_id,event_id);
revoke all on shop_private.audit_logs from public, anon, authenticated;

create function shop_private.reject_audit_rewrite()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'Audit history is append-only' using errcode = '42501';
end;
$$;
create trigger immutable_history before update or delete or truncate on shop_private.audit_logs
  for each statement execute function shop_private.reject_audit_rewrite();

-- Invoker RPCs pass only free-form reasons. SET restores the previous value on exit.
-- RLS and the existing role/transition guards still apply to these updates.
create function public.change_profile_role(p_target uuid, p_role text, p_reason text)
returns text language plpgsql security invoker set search_path = pg_catalog
set septem.audit_reason = '' as $$
begin
  perform set_config('septem.audit_reason',coalesce(p_reason,''),true);
  update public.profiles set role = p_role where id = p_target and role <> p_role;
  if not found then raise exception 'Unavailable or unchanged role'; end if;
  return p_role;
end;
$$;

create function public.cancel_order(p_order uuid, p_reason text)
returns text language plpgsql security invoker set search_path = pg_catalog
set septem.audit_reason = '' as $$
begin
  perform set_config('septem.audit_reason',coalesce(p_reason,''),true);
  update public.orders set status = 'cancelled' where id = p_order and status <> 'cancelled';
  if not found then raise exception 'Unavailable or cancelled order'; end if;
  return 'cancelled';
end;
$$;

-- Capture each logical business action once, in the transaction that caused it.
-- No event for derived subtotal updates, unchanged rows, or checkout retries.
create function shop_private.capture_event()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor public.profiles%rowtype;
  event_action text;
  linked_order uuid;
  number_snapshot text;
  subject text;
  prior jsonb;
  result jsonb;
  explanation text := '';
  annotation text := '';
begin
  case tg_argv[0]
    when 'order.created' then
      linked_order := new.order_id;
      select jsonb_build_object('status',o.status,'subtotal',o.subtotal,'has_quote_items',o.has_quote_items,
        'lines',(select jsonb_agg(to_jsonb(i) order by i.id) from public.order_items i where i.order_id=o.id))
        into strict result from public.orders o where o.id=linked_order;
    when 'quote.updated' then
      linked_order := new.order_id;
      subject := linked_order::text || ':' || new.version;
      prior := jsonb_build_object('version',new.version-1,'lines',new.before_lines);
      result := jsonb_build_object('version',new.version,'lines',new.after_lines);
      select coalesce(string_agg(value->>'reason',', ' order by key),'') into explanation
        from jsonb_each(new.after_lines)
        where value->'cents' is distinct from new.before_lines->key->'cents';
      annotation := new.zero_note;
    when 'quote.approved' then
      linked_order := new.order_id;
      subject := linked_order::text || ':' || new.version;
      prior := jsonb_build_object('version',new.version,'approved',false);
      result := jsonb_build_object('version',new.version,'approved',true,'self',new.self_review);
      select zero_note into strict explanation from shop_private.quote_revisions
        where order_id = linked_order and version = new.version;
      annotation := new.note;
    when 'quote.accepted' then
      linked_order := new.id;
      subject := linked_order::text || ':' || new.accepted_version;
      prior := jsonb_build_object('version',new.quote_version,'locked',false);
      result := jsonb_build_object('version',new.accepted_version,'locked',true,'subtotal',new.subtotal);
    when 'order.updated' then
      linked_order := new.id;
      prior := jsonb_build_object('status',old.status,'staff_note',old.staff_note);
      result := jsonb_build_object('status',new.status,'staff_note',new.staff_note);
      annotation := new.staff_note;
      if old.status <> new.status and new.status = 'cancelled' then
        explanation := current_setting('septem.audit_reason',true);
      end if;
    when 'role.changed' then
      subject := new.id::text;
      prior := jsonb_build_object('role',old.role);
      result := jsonb_build_object('role',new.role);
      explanation := current_setting('septem.audit_reason',true);
  end case;
  event_action := tg_argv[0];
  if event_action = 'role.changed' or
     (event_action = 'order.updated' and result->>'status' = 'cancelled' and prior->>'status' <> 'cancelled') then
    if coalesce(explanation,'') !~ '[^[:space:]]' then
      raise exception 'A reason is required' using errcode = '22023';
    end if;
  end if;
  if auth.uid() is null then
    raise exception 'Authenticated actor required' using errcode = '42501';
  end if;
  select * into actor from public.profiles where id = auth.uid();
  if not found then
    raise exception 'Authenticated actor required' using errcode = '42501';
  end if;
  if linked_order is not null then
    select order_no into strict number_snapshot from public.orders where id = linked_order;
  end if;
  insert into shop_private.audit_logs
    (actor_id,actor_name,actor_role,action,order_id,order_no,subject_id,before_data,after_data,reason,internal_note)
  values (actor.id,coalesce(nullif(trim(actor.display_name),''),actor.id::text),actor.role,
    event_action,linked_order,number_snapshot,coalesce(subject,number_snapshot),prior,result,trim(explanation),annotation);
  return new;
end;
$$;
revoke execute on function shop_private.capture_event(), shop_private.reject_audit_rewrite()
  from public, anon, authenticated;

create trigger log_checkout after insert on shop_private.checkout_requests
  for each row execute function shop_private.capture_event('order.created');
create trigger log_revision after insert on shop_private.quote_revisions
  for each row execute function shop_private.capture_event('quote.updated');
create trigger log_approval after insert on shop_private.zero_approvals
  for each row execute function shop_private.capture_event('quote.approved');
create trigger log_confirmation after update of accepted_version on public.orders
  for each row when (old.accepted_version is distinct from new.accepted_version)
  execute function shop_private.capture_event('quote.accepted');
create trigger log_order_change after update of status,staff_note on public.orders
  for each row when (old.status <> new.status or old.staff_note <> new.staff_note)
  execute function shop_private.capture_event('order.updated');
create trigger log_role_change after update of role on public.profiles
  for each row when (old.role <> new.role)
  execute function shop_private.capture_event('role.changed');

create function public.fetch_audit(p_order uuid default null)
returns setof shop_private.audit_logs language plpgsql stable security definer
set search_path = pg_catalog as $$
declare
  viewer text := coalesce(public.get_my_role(),'');
begin
  if viewer <> 'admin' and (viewer <> 'support' or p_order is null) then
    raise exception 'Not authorized for this history' using errcode = '42501';
  end if;
  if p_order is not null and not exists (select 1 from public.orders where id = p_order) then
    raise exception 'Unknown order' using errcode = '22023';
  end if;
  return query select * from shop_private.audit_logs
    where p_order is null or order_id = p_order order by event_id desc;
end;
$$;
revoke execute on function public.fetch_audit(uuid), public.change_profile_role(uuid,text,text),
  public.cancel_order(uuid,text) from public, anon;
grant execute on function public.fetch_audit(uuid), public.change_profile_role(uuid,text,text),
  public.cancel_order(uuid,text) to authenticated;
