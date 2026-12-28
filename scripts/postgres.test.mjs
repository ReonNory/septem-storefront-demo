import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const customer = "00000000-0000-0000-0000-000000000001";
const support = "00000000-0000-0000-0000-000000000003";

before(async () => {
  // Only the identity provider is simulated. PostgreSQL evaluates grants and policies.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
  `);
  await db.exec(await readFile(new URL("../supabase/schema.sql", import.meta.url), "utf8"));
  await db.exec(`
    insert into auth.users select ('00000000-0000-0000-0000-00000000000' || i)::uuid from generate_series(1,3) i;
    insert into profiles (id,email,role)
      select id, id || '@example.invalid', case when id = '${support}' then 'support' else 'customer' end from auth.users;
    insert into orders (order_no,user_id,customer_email,character_name,server_region,discord_username,staff_note)
      select right(id::text,1),id,email,'Demo','EU','demo','Staff only' from profiles where role='customer';
  `);
  await db.exec(`
    insert into auth.users values ('${admin}'), ('${deputy}');
    insert into profiles (id,email,role) values
      ('${admin}', 'admin@example.invalid','admin'), ('${deputy}', 'deputy@example.invalid','admin');
  `);
  await db.exec(`insert into shop_private.prices(product_id,product_name,unit_price,is_quote)
    values (101,'Fixed',12.50,false),(102,'Quote',0,true)`);
});
after(async () => db.close());

function queryAs(id, sql) {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('test.uid', $1, true)", [id]);
    return (await tx.query(sql)).rows;
  });
}

test("H01 same order query returns only owned rows for customers and all rows for support", async () => {
  const sql = "select order_no from public.orders order by order_no";
  assert.deepEqual(await queryAs(customer, sql), [{ order_no: "1" }]);
  assert.deepEqual(await queryAs(support, sql), [{ order_no: "1" }, { order_no: "2" }]);
});

test("H01 customers cannot read internal notes even on their own order", async () => {
  await assert.rejects(queryAs(customer, "select staff_note from public.orders"), {
    code: "42501",
  });
});

test("H01 staff can read the note through the staff function, customers cannot", async () => {
  const sql = "select public.read_staff_note(id) as note from public.orders where order_no = '1'";
  await assert.rejects(queryAs(customer, sql), { code: "42501" });
  assert.deepEqual(await queryAs(support, sql), [{ note: "Staff only" }]);
});

test("H01 storefront sessions cannot access private pricing", async () => {
  for (const id of [customer, support]) {
    await assert.rejects(queryAs(id, "select unit_price from shop_private.prices"), {
      code: "42501",
    });
  }
});

const admin = "00000000-0000-0000-0000-000000000004";
const deputy = "00000000-0000-0000-0000-000000000005";

test("H02 admins can edit their name but cannot demote themselves even with a deputy", async () => {
  const edit = await queryAs(
    admin,
    `update profiles set display_name='A' where id='${admin}' returning display_name`,
  );
  assert.deepEqual(edit, [{ display_name: "A" }]);
  await assert.rejects(
    queryAs(admin, `update profiles set role='customer' where id='${admin}'`),
    /own role/,
  );
});

test("H02 non-admins cannot promote themselves", async () => {
  for (const id of [customer, support]) {
    await assert.rejects(
      queryAs(id, `update profiles set role='admin' where id='${id}'`),
      /Only admins/,
    );
  }
});

test("H02 another admin can be demoted, but deleting the last admin through auth rolls back", async () => {
  await assert.rejects(
    queryAs(admin, `update profiles set role='customer' where role='admin'`),
    /own role/,
  );
  const change = await queryAs(
    admin,
    `select public.change_profile_role('${deputy}','support','Handoff') as role`,
  );
  assert.deepEqual(change, [{ role: "support" }]);
  await assert.rejects(db.exec(`delete from auth.users where id='${admin}'`), /last admin/);
  assert.deepEqual(await queryAs(admin, "select role from profiles where role='admin'"), [
    { role: "admin" },
  ]);
});

// Fault injection lives only in this ephemeral test database.
const other = "00000000-0000-0000-0000-000000000002";
async function basket(owner, key, product = 101) {
  const {
    rows: [line],
  } = await db.query(
    "insert into cart_items(user_id,item_key,product_id,product_name,quantity) values ($1,$2,$3,'Untrusted name',2) returning id",
    [owner, key, product],
  );
  return {
    id: line.id,
    product_id: product,
    quantity: 2,
    tier_name: "",
    addon_name: "",
    zone_name: "",
    expected_price: product === 102 ? 0 : 12.5,
    expected_quote: product === 102,
  };
}

async function checkout(lines, actor = customer) {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('test.uid', $1, true)", [actor]);
    const result = await tx.query(
      "select public.checkout_cart($1::jsonb,'Sam','EU','sam') as result",
      [JSON.stringify(lines)],
    );
    return result.rows[0].result;
  });
}

async function snapshot() {
  return (
    await db.query(`select
    (select jsonb_agg(o order by id) from orders o) as orders,
    (select jsonb_agg(i order by id) from order_items i) as items,
    (select jsonb_agg(c order by id) from cart_items c) as cart,
    (select jsonb_agg(r order by order_id) from shop_private.checkout_requests r) as requests,
    (select jsonb_agg(a order by event_id) from shop_private.audit_logs a) as audit`)
  ).rows[0];
}

test("H03 late failure restores cart, order, items and replay state; retry succeeds once", async () => {
  const a = await basket(customer, "fixed");
  const b = await basket(customer, "quote", 102);
  const untouched = await basket(customer, "keep");
  const theirs = await basket(other, "fixed");
  const before = await snapshot();
  await db.exec(`
    create function fail_after_cart_delete() returns trigger language plpgsql as $$
    begin
      if (select count(*) from public.order_items where product_id in (101,102)) = 2 then
        raise exception 'Injected failure after cart deletion';
      end if;
      raise exception 'Incomplete setup';
    end $$;
    create trigger inject_fault after delete on cart_items for each statement execute function fail_after_cart_delete();
  `);
  try {
    await assert.rejects(checkout([a, b]), /Injected failure after cart deletion/);
    assert.deepEqual(await snapshot(), before);
  } finally {
    await db.exec(
      "drop trigger inject_fault on cart_items; drop function fail_after_cart_delete()",
    );
  }
  const result = await checkout([a, b]);
  assert.ok(result.order_id);
  const after = await snapshot();
  assert.equal(after.orders.length, before.orders.length + 1);
  const order = after.orders.find((o) => o.id === result.order_id);
  assert.equal(order.subtotal, 25);
  assert.equal(order.has_quote_items, true);
  assert.deepEqual(
    after.items
      .filter((i) => i.order_id === order.id)
      .map((i) => i.product_name)
      .sort(),
    ["Fixed", "Quote"],
  );
  assert.deepEqual(after.cart.map((c) => c.id).sort(), [untouched.id, theirs.id].sort());
  assert.equal((await checkout([b, a])).order_id, order.id);
  assert.deepEqual(await snapshot(), after);
});

test("H03 price and availability changes report original indexes without consuming items", async () => {
  const a = await basket(customer, "stale");
  const b = await basket(customer, "removed", 999);
  const before = await snapshot();
  assert.deepEqual(await checkout([b, { ...a, expected_price: 11 }]), {
    invalid_indexes: [0],
    changes: [{ index: 1, unit_price: 12.5, is_quote: false }],
  });
  assert.deepEqual(await snapshot(), before);
});

test("H03 rejects empty, foreign, duplicate, changed and non-customer selections", async () => {
  const a = await basket(customer, "check");
  const before = await snapshot();
  for (const lines of [[], [a, a], [{ ...a, quantity: 1 }], [{ ...a, tier_name: "other" }]]) {
    await assert.rejects(checkout(lines), { code: "22023" });
  }
  await assert.rejects(checkout([a], other), { code: "22023" });
  await assert.rejects(checkout([a], support), { code: "42501" });
  assert.deepEqual(await snapshot(), before);
});

test("H03 five orders per ten minutes, replays remain free at the limit", async () => {
  const buyer = "00000000-0000-0000-0000-000000000006";
  await db.exec(
    `insert into auth.users values ('${buyer}'); insert into profiles(id,email) values ('${buyer}','limit@example.invalid')`,
  );
  let last, result;
  for (let i = 0; i < 5; i++) {
    last = await basket(buyer, String(i));
    result = await checkout([last], buyer);
    assert.ok(result.order_id);
  }
  const extra = await basket(buyer, "extra");
  assert.deepEqual(await checkout([last], buyer), result);
  await assert.rejects(checkout([extra], buyer), /rate limit/);
  await db.query("update orders set created_at=now()-interval '11 minutes' where id=$1", [
    result.order_id,
  ]);
  assert.ok((await checkout([extra], buyer)).order_id);
});

// Dedicated orders avoid sharing checkout rate limits with H03.
async function statusFixture(name, quote = false, price = 25) {
  const result = await db.query(
    `insert into orders(order_no,user_id,customer_email,character_name,server_region,discord_username)
    values ($1,$2,'test@example.invalid','Sam','EU','sam') returning id`,
    [name, customer],
  );
  const id = result.rows[0].id;
  await db.query(
    `insert into order_items(order_id,product_id,product_name,unit_price,is_quote,price_confirmed,quantity)
    values ($1,101,'Service',$2,$3,not $3,1)`,
    [id, price, quote],
  );
  return id;
}

function changeStatus(id, status, actor = support) {
  if (status === "cancelled")
    return queryAs(actor, `select public.cancel_order('${id}','Requested') as status`);
  return queryAs(actor, `update orders set status='${status}' where id='${id}' returning status`);
}

test("H04 neither Support nor Admin may skip service; customers cannot update status", async () => {
  const id = await statusFixture("H04-skip");
  assert.deepEqual(await changeStatus(id, "paid", customer), []);
  for (const actor of [support, admin]) {
    for (const next of ["completed", "in_progress"]) {
      await assert.rejects(changeStatus(id, next, actor), { code: "23514" });
    }
  }
  assert.deepEqual(await changeStatus(id, "paid"), [{ status: "paid" }]);
  await assert.rejects(changeStatus(id, "completed"), { code: "23514" });
  for (const status of ["in_progress", "completed"]) {
    assert.deepEqual(await changeStatus(id, status), [{ status }]);
  }
  for (const next of ["pending", "cancelled", "in_progress"]) {
    await assert.rejects(changeStatus(id, next), { code: "23514" });
  }
  assert.equal(
    (
      await queryAs(
        admin,
        `update orders set staff_note='Done',status='completed' where id='${id}' returning status`,
      )
    ).length,
    1,
  );
});

test("H04 unresolved quotes and zero totals cannot be marked paid or started without approval and confirmation", async () => {
  for (const quote of [true, false]) {
    const id = await statusFixture("H04-zero-" + quote, quote, 0);
    for (const status of ["paid", "in_progress"]) {
      await assert.rejects(changeStatus(id, status), { code: "23514" });
    }
    assert.deepEqual(await changeStatus(id, "cancelled"), [{ status: "cancelled" }]);
    await assert.rejects(changeStatus(id, "pending"), { code: "23514" });
    if (quote)
      await assert.rejects(
        db.query("update order_items set unit_price=12 where order_id=$1", [id]),
        { code: "23514" },
      );
  }
});

test("H04 paid and active orders may be cancelled; locked prices cannot change", async () => {
  for (const active of [false, true]) {
    const id = await statusFixture("H04-cancel-" + active);
    await changeStatus(id, "paid");
    if (active) await changeStatus(id, "in_progress");
    await assert.rejects(db.query("update order_items set unit_price=1 where order_id=$1", [id]), {
      code: "23514",
    });
    assert.deepEqual(await changeStatus(id, "cancelled"), [{ status: "cancelled" }]);
  }
});

test("H04 entering a price alone does not establish customer acceptance", async () => {
  const id = await statusFixture("H04-unaccepted", true, 0);
  await publish(support, id, 0, [{ id: await lineId(id), cents: 3100 }]);
  await assert.rejects(changeStatus(id, "paid", admin), { code: "23514" });
  await assert.rejects(changeStatus(id, "in_progress", admin), { code: "23514" });
});

async function publish(actor, id, version, lines, zeroNote = "") {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('test.uid',$1,true)", [actor]);
    const result = await tx.query("select public.publish_quote($1,$2,$3::jsonb,$4) as version", [
      id,
      version,
      JSON.stringify(lines),
      zeroNote,
    ]);
    return result.rows[0].version;
  });
}

async function lineId(id) {
  return (await db.query("select id from order_items where order_id=$1", [id])).rows[0].id;
}

test("H05 A102: two staff drafts from v0, only the first commits", async () => {
  const id = await statusFixture("A102", false, 89);
  const fixed = { id: await lineId(id), cents: 8900 };
  const extra = await db.query(
    "insert into order_items(order_id,product_id,product_name,is_quote,quantity) values ($1,102,'Extra',true,1) returning id",
    [id],
  );
  const quote = { id: extra.rows[0].id, cents: 3100 };
  assert.equal(await publish(support, id, 0, [quote, fixed]), 1);
  await assert.rejects(publish(admin, id, 0, [fixed, { ...quote, cents: 2100 }]), /Stale quote/);
  assert.deepEqual(
    await queryAs(customer, `select quote_version,subtotal::int from orders where id='${id}'`),
    [{ quote_version: 1, subtotal: 120 }],
  );
  assert.equal(
    await publish(admin, id, 1, [fixed, { ...quote, cents: 2100, reason: "Negotiated Price" }]),
    2,
  );
  const history = (
    await db.query(
      "select * from shop_private.quote_revisions where order_id=$1 order by version",
      [id],
    )
  ).rows;
  assert.equal(history.length, 2);
  assert.equal(history[0].before_lines[quote.id].cents, null);
  assert.equal(history[0].after_lines[quote.id].cents, 3100);
  assert.deepEqual(history[1].before_lines, history[0].after_lines);
  assert.equal(history[1].after_lines[quote.id].cents, 2100);
  assert.deepEqual(
    history.map((row) => row.actor_role),
    ["support", "admin"],
  );
  await assert.rejects(queryAs(customer, "select * from shop_private.quote_revisions"), {
    code: "42501",
  });
  await assert.rejects(changeStatus(id, "paid"), { code: "23514" });
});

test("H05 invalid drafts never write partial prices or advance the version", async () => {
  const id = await statusFixture("H05-validation");
  const line = { id: await lineId(id), cents: 0, reason: "Other", note: "Gift" };
  await assert.rejects(publish(customer, id, 0, [line], "Gift"), { code: "42501" });
  await assert.rejects(
    queryAs(admin, `update order_items set unit_price=1 where order_id='${id}'`),
    { code: "42501" },
  );
  for (const lines of [
    [],
    [line, line],
    [{ ...line, cents: -1 }],
    [{ ...line, cents: 0.5 }],
    [{ ...line, cents: null }],
    [{ ...line, note: "  " }],
    [{ ...line, reason: null }],
    [{ ...line, id: customer }],
  ]) {
    await assert.rejects(publish(support, id, 0, lines, "Gift"), { code: "22023" });
  }
  await assert.rejects(publish(support, id, 0, [line]), { code: "22023" });
  assert.equal(await publish(support, id, 0, [line], "Gift"), 1);
  await assert.rejects(changeStatus(id, "in_progress"), { code: "23514" });
});

test("H05 price increases compare with the original amount, pure reductions can proceed", async () => {
  const id = await statusFixture("H05-baseline", false, 150);
  const line = { id: await lineId(id), reason: "Negotiated Price" };
  for (const [version, cents] of [18000, 17500, 14000].entries()) {
    assert.equal(await publish(support, id, version, [{ ...line, cents }]), version + 1);
    if (cents > 15000) await assert.rejects(changeStatus(id, "paid"), { code: "23514" });
  }
  await changeStatus(id, "paid");
  await assert.rejects(publish(admin, id, 3, [{ ...line, cents: 13000 }]), /locked/);
});

test("H05 zero approvals stay on the reviewed revision and customer confirmation locks the order", async () => {
  const id = await statusFixture("H05-free");
  const item = await lineId(id);
  const gift = { id: item, cents: 0, reason: "Negotiated Price" };
  const accept = (actor, v) => queryAs(actor, `select accept_quote('${id}',${v})`);
  const approve = (actor, v, note = "") =>
    queryAs(actor, `select approve_zero('${id}',${v},'${note}')`);
  await publish(admin, id, 0, [gift], "Gift");
  await assert.rejects(accept(customer, 1), /not ready/);
  await assert.rejects(approve(support, 1), { code: "42501" });
  await assert.rejects(approve(admin, 1, "  "), /explanation/);
  await approve(admin, 1, "Reviewed");
  await assert.rejects(changeStatus(id, "in_progress"), { code: "23514" });
  await publish(support, id, 1, [{ ...gift, cents: 100 }]);
  await publish(support, id, 2, [gift], "New gift");
  await assert.rejects(accept(customer, 1), /Stale/);
  await assert.rejects(accept(customer, 3), /not ready/);
  await approve(admin, 3);
  await assert.rejects(accept(other, 3), { code: "42501" });
  await accept(customer, 3);
  await assert.rejects(publish(admin, id, 3, [{ ...gift, cents: 100 }]), /locked/);
  await assert.rejects(db.query("update order_items set unit_price=3 where order_id=$1", [id]), {
    code: "23514",
  });
  await assert.rejects(changeStatus(id, "paid"), { code: "23514" });
  await changeStatus(id, "in_progress");
  await changeStatus(id, "completed");
  const approvals = await db.query(
    "select version,self_review from shop_private.zero_approvals where order_id=$1 order by version",
    [id],
  );
  assert.deepEqual(approvals.rows, [
    { version: 1, self_review: true },
    { version: 3, self_review: false },
  ]);
});
test("H05 owner accepts a priced TBD then staff can mark paid", async () => {
  const id = await statusFixture("H05-priced", true, 0);
  await assert.rejects(queryAs(customer, `select accept_quote('${id}',0)`), /not ready/);
  await publish(support, id, 0, [{ id: await lineId(id), cents: 3100 }]);
  await queryAs(customer, `select accept_quote('${id}',1)`);
  assert.deepEqual(await changeStatus(id, "paid"), [{ status: "paid" }]);
});

function history(actor, id) {
  return queryAs(
    actor,
    id
      ? `select * from public.fetch_audit('${id}') order by event_id`
      : "select * from public.fetch_audit() order by event_id",
  );
}

test("H06 audit snapshots outlive staff rename, role change and account deletion", async () => {
  const former = "00000000-0000-0000-0000-000000000007";
  await db.exec(`insert into auth.users values ('${former}');
    insert into profiles(id,email,display_name,role) values ('${former}','staff@example.invalid','Maya','support')`);
  const id = await statusFixture("H06-departure", false, 120);
  const gift = { id: await lineId(id), cents: 0, reason: "Other", note: "Service recovery" };
  await publish(former, id, 0, [gift], "Full compensation");
  await queryAs(former, `update profiles set display_name='Renamed' where id='${former}'`);
  await assert.rejects(
    queryAs(admin, `update profiles set role='customer' where id='${former}'`),
    /reason/,
  );
  await queryAs(admin, `select public.change_profile_role('${former}','customer','End of shift')`);
  await assert.rejects(history(former, id), { code: "42501" });
  await db.query("delete from auth.users where id=$1", [former]);
  const events = await history(support, id);
  assert.equal(events.length, 1);
  const [e] = events;
  assert.deepEqual(
    [e.actor_id, e.actor_name, e.actor_role, e.action],
    [former, "Maya", "support", "quote.updated"],
  );
  assert.equal(e.before_data.lines[gift.id].cents, 12000);
  assert.equal(e.after_data.lines[gift.id].cents, 0);
  assert.equal(e.internal_note, "Full compensation");
  const roleEvent = (await history(admin)).find(
    (r) => r.subject_id === former && r.action === "role.changed",
  );
  assert.equal(roleEvent.reason, "End of shift");
  assert.equal(roleEvent.before_data.role, "support");
  assert.equal(roleEvent.after_data.role, "customer");
});

test("H06 staff access is scoped and history cannot be forged or rewritten", async () => {
  const id = await statusFixture("H06-access");
  await queryAs(support, `update orders set staff_note='Call back' where id='${id}'`);
  await assert.rejects(history(customer, id), { code: "42501" });
  await assert.rejects(history(support), { code: "42501" });
  await assert.rejects(history(support, customer), { code: "22023" });
  for (const actor of [support, admin]) {
    for (const sql of [
      "select * from shop_private.audit_logs",
      "insert into shop_private.audit_logs default values",
      "update shop_private.audit_logs set reason='oops'",
      "delete from shop_private.audit_logs",
      "truncate shop_private.audit_logs",
    ]) {
      await assert.rejects(queryAs(actor, sql), { code: "42501" });
    }
  }
  for (const command of [
    "update shop_private.audit_logs set reason='x'",
    "delete from shop_private.audit_logs",
    "truncate shop_private.audit_logs",
  ]) {
    await assert.rejects(db.exec(command), /append-only/);
  }
  await assert.rejects(queryAs(support, `select public.cancel_order('${id}','  ')`), /reason/);
  await queryAs(support, `select public.cancel_order('${id}','Customer request')`);
  const rows = await history(support, id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].after_data.staff_note, "Call back");
  assert.equal(rows[1].reason, "Customer request");
});

test("H06 checkout replay, approval, confirmation and service appear exactly once", async () => {
  const line = await basket(other, "audited");
  const { order_id: id } = await checkout([line], other);
  await checkout([line], other);
  await publish(
    support,
    id,
    0,
    [{ id: await lineId(id), cents: 0, reason: "Negotiated Price" }],
    "Gift",
  );
  await queryAs(admin, `select approve_zero('${id}',1)`);
  await queryAs(other, `select accept_quote('${id}',1)`);
  await changeStatus(id, "in_progress");
  await changeStatus(id, "completed");
  const events = await history(support, id);
  assert.deepEqual(
    events.map((e) => e.action),
    [
      "order.created",
      "quote.updated",
      "quote.approved",
      "quote.accepted",
      "order.updated",
      "order.updated",
    ],
  );
  assert.equal(events[0].after_data.subtotal, 25);
  assert.equal(events[3].actor_id, other);
});

test("H06 failed audit insert rolls back quote revision and totals", async () => {
  const id = await statusFixture("H06-failure");
  const before = await snapshot();
  await db.exec(`create function fail_audit() returns trigger language plpgsql as $$
    begin raise exception 'Injected audit failure'; end $$;
    create trigger inject_audit before insert on shop_private.audit_logs for each row execute function public.fail_audit();`);
  try {
    await assert.rejects(
      publish(support, id, 0, [{ id: await lineId(id), cents: 1500, reason: "Negotiated Price" }]),
      /Injected audit failure/,
    );
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await history(admin, id), []);
    assert.equal(
      (await db.query("select * from shop_private.quote_revisions where order_id=$1", [id])).rows
        .length,
      0,
    );
  } finally {
    await db.exec(
      "drop trigger inject_audit on shop_private.audit_logs; drop function public.fail_audit()",
    );
  }
});

test("H06 anonymous reads fail and quote audit reasons describe only this revision", async () => {
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      await tx.query("select * from public.fetch_audit()");
    }),
    { code: "42501" },
  );
  const id = await statusFixture("H06-reasons");
  const a = { id: await lineId(id), cents: 2100, reason: "Other", note: "Correction" };
  const inserted = await db.query(
    "insert into order_items(order_id,product_id,product_name,unit_price,quantity) values ($1,102,'Extra',5,1) returning id",
    [id],
  );
  const b = { id: inserted.rows[0].id, cents: 500 };
  await publish(support, id, 0, [a, b]);
  await publish(admin, id, 1, [a, { ...b, cents: 400, reason: "Negotiated Price" }]);
  const events = await history(support, id);
  assert.deepEqual(
    events.map((e) => e.reason),
    ["Other", "Negotiated Price"],
  );
  assert.equal(events[1].after_data.lines[a.id].note, "Correction");
});

test("C checkout replay keeps a fresh identical basket available for a second purchase", async () => {
  const buyer = "00000000-0000-0000-0000-000000000091";
  await db.exec(`insert into auth.users values ('${buyer}');
    insert into profiles(id,email) values ('${buyer}','repeat@example.invalid')`);
  const first = await basket(buyer, "repeat");
  const original = await checkout([first], buyer);
  assert.ok(original.order_id);
  const next = await basket(buyer, "repeat");
  assert.notEqual(first.id, next.id);
  const before = await snapshot();
  assert.deepEqual(await checkout([first], buyer), original);
  await assert.rejects(checkout([{ ...first, quantity: 1 }], buyer), { code: "22023" });
  assert.deepEqual(await snapshot(), before);
  const second = await checkout([next], buyer);
  assert.ok(second.order_id);
  assert.notEqual(second.order_id, original.order_id);
  const after = await snapshot();
  assert.equal(after.orders.length, before.orders.length + 1);
  assert.equal(after.requests.length, before.requests.length + 1);
  assert.equal(after.audit.length, before.audit.length + 1);
  assert.equal(
    after.cart.some((line) => line.id === next.id),
    false,
  );
});

test("C database owner without an application identity cannot promote a profile", async () => {
  const before = await snapshot();
  await assert.rejects(db.exec(`update profiles set role='admin' where id='${customer}'`), {
    code: "42501",
  });
  assert.deepEqual(await queryAs(customer, "select role from profiles"), [{ role: "customer" }]);
  assert.deepEqual(await snapshot(), before);
});

test("8F02 capture_event explicitly rejects missing or unknown auth.uid() with 42501 and rolls back", async () => {
  const id = await statusFixture("8F02-no-actor");
  const before = await snapshot();

  // 1) Direct order mutation with auth.uid() IS NULL must fail with 42501 (not P0002) and roll back
  await assert.rejects(
    db.exec(`update public.orders set staff_note = 'unauthenticated edit' where id = '${id}'`),
    { code: "42501" },
  );
  assert.deepEqual(await snapshot(), before);

  // 2) Direct order mutation with an auth.uid() that has no profile row must also fail with 42501 and roll back
  const ghostActor = "00000000-0000-0000-0000-0000000000fe";
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [ghostActor]);
      await tx.query("update public.orders set staff_note = 'ghost edit' where id = $1", [id]);
    }),
    { code: "42501" },
  );
  assert.deepEqual(await snapshot(), before);
});
