import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { dev, preview } from "astro";
import { chromium } from "playwright";

// Use a fresh browser context for each case. Never reset a developer's own demo data.
const development = process.env.ASTRO_DEV === "1";
let server, browser, baseURL;
before(async () => {
  const start = development ? dev : preview;
  server = await start({
    server: { host: "127.0.0.1", port: development ? 4356 : 4355 },
    // Astro 5's developer toolbar reads localStorage before the app can handle denial.
    devToolbar: { enabled: false },
    logLevel: "silent",
  });
  baseURL = "http://127.0.0.1:" + (development ? server.address.port : server.port);
  const channel = process.env.BROWSER_CHANNEL;
  browser = await chromium.launch(
    channel === "chromium" || channel === "none" ? {} : { channel: channel || "chrome" },
  );
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

async function session(t, width = 390, height = 844) {
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    viewport: { width, height },
  });
  const p = await context.newPage();
  p.setDefaultTimeout(8000);
  if (development) p.setDefaultNavigationTimeout(30000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.stack || e.message));
  p.on("console", (entry) => {
    if (entry.type() === "error" && /hydration|#418/i.test(entry.text())) errors.push(entry.text());
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], "Unexpected browser errors");
  });
  const demo = p.getByRole("button", { name: /^DEMO ·/ });
  const open = async () => {
    if ((await demo.getAttribute("aria-expanded")) !== "true") await demo.click();
  };
  const role = async (name) => {
    await open();
    await p.getByRole("button", { name: new RegExp("^" + name + " ") }).click();
  };
  return { p, demo, open, role };
}

test("mobile toolbar, touch dismissal and enlarged purchase bar", async (t) => {
  const { p, demo, open, role } = await session(t);
  await p.goto("/products/1");
  await role("Support");
  await p.getByLabel("Staff Order Portal").waitFor();
  assert.equal(await demo.getAttribute("aria-expanded"), "false");
  await p.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390, 640, 768, 844, 1023, 1024, 1280]) {
    await p.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    const brand = await p.locator('header a[href="/"] img + span').boundingBox();
    const trigger = await demo.boundingBox();
    if (width < 1024) {
      if (brand) assert.ok(brand.x + brand.width <= trigger.x, "brand overlap at " + width);
      const bar = await p.locator("#quick-order").boundingBox();
      assert.ok(bar && trigger.y + trigger.height < bar.y, "bar overlap at " + width);
    } else {
      assert.equal(await p.locator("#quick-order").isVisible(), false);
    }
    if (width === 844) {
      await open();
      await p.touchscreen.tap(650, 150);
      await p.locator('button[aria-label^="DEMO"][aria-expanded="false"]').waitFor();
    }
  }
  await p.setViewportSize({ width: 320, height: 600 });
  await p.addStyleTag({ content: "html { font-size: 200% !important }" });
  await p.evaluate(() => window.scrollTo({ top: 650, behavior: "instant" }));
  await p.locator("#back-to-top.is-visible").waitFor();
  await p.waitForFunction(() => {
    const bar = document.querySelector("#quick-order");
    const back = document.querySelector("#back-to-top");
    return (
      bar.offsetHeight && back.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top
    );
  });
  assert.equal(await p.locator("#quick-price").innerText(), "$89.00");
  await p.locator("#quick-buy").click({ trial: true });
});

test("late order islands hydrate on direct visits and reloads", async (t) => {
  const { p } = await session(t, 1280, 820);
  let delayed = 0;
  await p.route(/\/(OrdersListView|OrderDetailView)[^/]*\.(tsx|js)(\?.*)?$/, async (route) => {
    // Let the header restore the local identity before hydrating each order island.
    await new Promise((resolve) => setTimeout(resolve, 750));
    delayed++;
    await route.continue();
  });
  for (const url of ["/orders", "/orders/detail?id=demo-order-102"]) {
    await p.goto(url);
    await p
      .getByText(/SP-20261224-A102/)
      .first()
      .waitFor();
    await p.reload();
    await p
      .getByText(/SP-20261224-A102/)
      .first()
      .waitFor();
  }
  assert.ok(delayed >= 4, "Order components were not delayed on all four loads");
});

test("removing the only Support keeps Admin and reset restores Support", async (t) => {
  const { p, role, demo } = await session(t);
  await p.goto("/staff/users");
  await role("Admin");
  const select = p.getByLabel(/Role for Maya/);
  await select.selectOption("customer");
  await select.locator("..").getByRole("button", { name: "Save" }).click();
  await p.getByRole("dialog").getByRole("textbox").fill("Coverage change");
  await p.getByRole("dialog").getByRole("textbox").press("Enter");
  await p.getByText("Saved", { exact: true }).waitFor();
  await role("Support");
  await p
    .getByRole("alert")
    .filter({ hasText: /No support account/ })
    .waitFor();
  assert.equal(await demo.getAttribute("aria-label"), "DEMO · ADMIN");
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForEvent("load"),
    p.getByRole("button", { name: "Reset Demo Data" }).click(),
  ]);
  await role("Support");
  await p.getByText("Admin Only", { exact: true }).waitFor();
  assert.equal(await demo.getAttribute("aria-label"), "DEMO · SUPPORT");
});

test("walkthrough links lead to price review, booking and a separate quote", async (t) => {
  const { p, demo, open, role } = await session(t);
  await p.goto("/");
  await p.getByRole("link", { name: "3-minute tour" }).first().click();
  await p.waitForURL(/#demo-tour$/);
  await open();
  await p.getByRole("checkbox", { name: /Simulate/ }).check();
  await demo.click();
  await p.getByRole("link", { name: "Open Cart", exact: true }).click();
  await p.getByRole("link", { name: "Proceed to Checkout" }).click();
  await p.fill("#character-name", "Sable");
  await p.fill("#discord-username", "sam.demo");
  const submit = p.getByRole("button", { name: "Place Order" });
  await submit.click();
  await p.getByText(/No order was placed/).waitFor();
  assert.equal(await submit.isDisabled(), true);
  await p.locator("form input[type=checkbox]").check();
  await submit.click();
  await p.waitForURL(/orders\/detail/);
  await p
    .getByText(/\$104\.00/)
    .first()
    .waitFor();

  await role("Support");
  await open();
  await p.locator("header").getByRole("link", { name: "Staff Orders", exact: true }).click();
  await p
    .getByText(/SP-20261224-A102/)
    .first()
    .waitFor();
  await openA102(p);
  await p.getByPlaceholder("Unit price").fill("31");
  await p
    .locator("section")
    .filter({ has: p.getByPlaceholder("Unit price") })
    .last()
    .getByRole("button", { name: "Publish quote" })
    .click();
  await p
    .getByText(/Final confirmation required/)
    .first()
    .waitFor();
  await p
    .getByText(/\$120\.00/)
    .first()
    .waitFor();
  await role("Customer");
  await open();
  await p.locator("header").getByRole("link", { name: "My Orders", exact: true }).click();
  await p
    .getByText(/\$120\.00/)
    .first()
    .waitFor();
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.reload();
  await p.getByText(/Price and services locked/).waitFor();
});

test("another tab changes role during checkout and stale submission is rejected", async (t) => {
  const { p } = await session(t);
  await p.goto("/checkout");
  await p.fill("#character-name", "Sable");
  await p.fill("#discord-username", "sam.demo");
  const second = await p.context().newPage();
  await second.goto("/");
  await second.getByRole("button", { name: /^DEMO · CUSTOMER/ }).click();
  await second.getByRole("button", { name: /^Support Confirm/ }).click();
  await p
    .getByRole("alert")
    .filter({ hasText: /another tab/ })
    .waitFor();
  const saved = await second.evaluate(() => localStorage.septem_demo_db_v1);
  await p.getByRole("button", { name: "Place Order" }).click();
  await p
    .getByText(/another tab/)
    .nth(1)
    .waitFor();
  assert.equal(await second.evaluate(() => localStorage.septem_demo_db_v1), saved);
  await p.getByRole("button", { name: "Reload", exact: true }).click();
  await p.getByRole("button", { name: /^DEMO · SUPPORT/ }).waitFor();
});

test("legacy guest cart migrates once even when removing the old key fails", async (t) => {
  const { p, role } = await session(t);
  await p.goto("/cart");
  await p.getByText("Proceed to Checkout").waitFor();
  await p.evaluate(() => {
    const db = JSON.parse(localStorage.septem_demo_db_v1);
    db.version = 1;
    delete db.trades;
    delete db.audit;
    delete db.guestCart;
    localStorage.septem_demo_guest_cart_v1 = JSON.stringify(db.carts[db.activeUserId]);
    db.activeUserId = null;
    localStorage.septem_demo_db_v1 = JSON.stringify(db);
  });
  await p.addInitScript(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === "septem_demo_guest_cart_v1") throw new Error("blocked cleanup");
      return remove.call(this, key);
    };
  });
  await p.reload();
  await p
    .getByRole("alert")
    .filter({ hasText: /previous copy/ })
    .waitFor();
  await p.getByRole("button", { name: "Dismiss" }).click();
  await role("Customer");
  await p
    .getByText(/178\.00/)
    .first()
    .waitFor();
  await p.reload();
  await p
    .getByText(/178\.00/)
    .first()
    .waitFor();
  const db = await p.evaluate(() => JSON.parse(localStorage.septem_demo_db_v1));
  assert.deepEqual(db.guestCart, []);
  assert.equal(db.carts[db.activeUserId][0].quantity, 2);
});

test("unsupported snapshots are preserved until a confirmed reset", async (t) => {
  const { p, role, open } = await session(t);
  await p.goto("/");
  await p.evaluate(() => {
    localStorage.septem_demo_db_v1 = '{"version":42}';
  });
  await p.reload();
  await p.getByText(/Unsupported data version/).waitFor();
  await role("Admin");
  assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), '{"version":42}');
  await open();
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForEvent("load"),
    p.getByRole("button", { name: "Reset Demo Data" }).click(),
  ]);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.septem_demo_db_v1).version), 4);
});

test("blocked storage shows a warning and never reports a successful reservation", async (t) => {
  const { p } = await session(t);
  await p.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Denied", "SecurityError");
      },
    });
  });
  await p.goto("/checkout");
  await p
    .getByRole("alert")
    .filter({ hasText: /Site storage unavailable/ })
    .waitFor();
  await p.fill("#character-name", "Sable");
  await p.fill("#discord-username", "sam.demo");
  await p.getByRole("button", { name: "Place Order" }).click();
  await p
    .getByText(/Site storage unavailable/)
    .nth(1)
    .waitFor();
  assert.match(p.url(), /checkout/);
});

async function openA102(p) {
  await p.locator("summary").filter({ hasText: "SP-20261224-A102" }).click();
}

test("E01 staff can collapse an order without losing its quote draft", async (t) => {
  const { p, role } = await session(t, 360, 800);
  await p.goto("/staff/orders");
  await role("Support");
  const price = p.getByPlaceholder("Unit price");
  await price.waitFor({ state: "attached" });
  assert.equal(await price.isVisible(), false);
  const summary = p.locator("summary").filter({ hasText: "SP-20261224-A102" });
  assert.match(await summary.innerText(), /Pending Quote/i);
  assert.match(await summary.innerText(), /89\.00/);
  await summary.press("Enter");
  await price.fill("31");
  await summary.press("Space");
  assert.equal(await price.isVisible(), false);
  await summary.tap();
  await price.waitFor();
  assert.equal(await price.inputValue(), "31");
});

test("Admin self-approval is separate and explanations remain internal", async (t) => {
  const { p, role } = await session(t, 360, 800);
  await p.goto("/staff/orders");
  await role("Admin");
  await openA102(p);
  const panel = p
    .locator("section")
    .filter({ has: p.getByPlaceholder("Unit price") })
    .last();
  await panel.getByPlaceholder("USD").fill("0");
  await panel.getByRole("button", { name: "Discard" }).click();
  assert.equal(await panel.getByPlaceholder("USD").inputValue(), "89");
  await panel.getByPlaceholder("USD").fill("0");
  await panel.getByPlaceholder("Unit price").fill("0");
  for (const reason of await panel.locator("select").all())
    await reason.selectOption("Negotiated Price");
  await panel.getByPlaceholder("Reason for entire zero-price order").fill("Internal waiver");
  await panel.getByRole("button", { name: "Publish quote" }).click();
  await panel.getByText(/Self-approval/).waitFor();
  const approve = panel.getByRole("button", { name: /Approve zero/ });
  await approve.click();
  await panel.getByRole("alert").waitFor();
  await panel.getByLabel("Approval note").fill("Internal check");
  await approve.click();
  await panel.getByText("No payment required").waitFor();
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("No payment required").first().waitFor();
  assert.equal(await p.getByText(/Internal waiver|Internal check/).count(), 0);
  assert.equal(await p.getByText("Negotiated Price").count(), 2);
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();
});

test("A01 approved zero-price order starts and completes after customer confirmation without Paid", async (t) => {
  const { p, role } = await session(t, 1280, 820);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const panel = p
    .locator("section")
    .filter({ has: p.getByPlaceholder("Unit price") })
    .last();
  await panel.getByPlaceholder("USD").fill("0");
  await panel.getByPlaceholder("Unit price").fill("0");
  for (const reason of await panel.locator("select").all())
    await reason.selectOption("Negotiated Price");
  await panel.getByPlaceholder("Reason for entire zero-price order").fill("Event prize");
  await panel.getByRole("button", { name: "Publish quote" }).click();
  await panel.getByText(/Awaiting zero-price approval/).waitFor();

  await role("Admin");
  const approvePanel = p.locator("section").filter({ hasText: "Event prize" }).last();
  await approvePanel.getByLabel("Approval note").fill("Verified prize");
  await approvePanel.getByRole("button", { name: /Approve zero-price quote v1/ }).click();
  await p.getByText("No payment required").first().waitFor();

  // Before customer confirmation, both Paid and In Progress stay disabled.
  const statusSelect = p.getByLabel("Status for SP-20261224-A102");
  assert.equal(await statusSelect.locator('option[value="paid"]').isDisabled(), true);
  assert.equal(await statusSelect.locator('option[value="in_progress"]').isDisabled(), true);

  // Customer confirms the approved zero-price version.
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  // Support can now move Pending -> In Progress -> Completed directly, persisting across reload.
  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const selectAfterLock = p.getByLabel("Status for SP-20261224-A102");
  assert.equal(await selectAfterLock.locator('option[value="paid"]').isDisabled(), true);
  assert.equal(await selectAfterLock.locator('option[value="in_progress"]').isDisabled(), false);
  await selectAfterLock.selectOption("in_progress");
  await selectAfterLock.locator("../..").getByRole("button", { name: "Update Order" }).click();
  await selectAfterLock.locator("../..").getByText("Saved", { exact: true }).waitFor();

  await p.reload();
  await openA102(p);
  const selectInProgress = p.getByLabel("Status for SP-20261224-A102");
  assert.equal(await selectInProgress.inputValue(), "in_progress");
  assert.equal(await selectInProgress.locator('option[value="paid"]').isDisabled(), true);
  await selectInProgress.selectOption("completed");
  await selectInProgress.locator("../..").getByRole("button", { name: "Update Order" }).click();
  await selectInProgress.locator("../..").getByText("Saved", { exact: true }).waitFor();

  await p.reload();
  await openA102(p);
  assert.equal(await p.getByLabel("Status for SP-20261224-A102").inputValue(), "completed");
  const persisted = await p.evaluate(() => {
    const db = JSON.parse(localStorage.septem_demo_db_v1);
    return {
      order: db.orders.find((o) => o.id === "demo-order-102"),
      trade: db.trades.find((tr) => tr.orderId === "demo-order-102"),
    };
  });
  assert.equal(persisted.order.status, "completed");
  assert.equal(persisted.trade.paymentEvidence, "verified");
  assert.ok(persisted.trade.quotes.at(-1).approval);
  assert.equal(persisted.trade.lock.via, "customer");
  assert.deepEqual(persisted.trade.payments, []);
});

test("A03 E03 dismissing cancel or role dialogs exits cleanly while blank reasons are still blocked", async (t) => {
  const { p, role } = await session(t, 1280, 820);

  // 1) StaffOrdersView: dismissing cancellation dialog causes no error, save, or audit.
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const statusSelect = p.getByLabel("Status for SP-20261224-A102");
  await statusSelect.waitFor();
  const beforeOrderRaw = await p.evaluate(() => localStorage.septem_demo_db_v1);
  await statusSelect.selectOption("cancelled");
  const updateBtn = statusSelect.locator("../..").getByRole("button", { name: "Update Order" });

  {
    await updateBtn.press("Enter");
    const dialog = p.getByRole("dialog");
    assert.equal(await dialog.isVisible(), true);
    const input = dialog.getByRole("textbox");
    assert.equal(await input.evaluate((el) => el === document.activeElement), true);
    await input.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await updateBtn.evaluate((el) => el === document.activeElement), true);
    assert.equal(await p.getByText(/Enter a cancellation reason/).count(), 0);
    assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), beforeOrderRaw);
    await updateBtn.click();
    await input.fill("   ");
    await input.press("Enter");
    await dialog.getByText(/Enter a cancellation reason/).waitFor();
    assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), beforeOrderRaw);
    await input.fill("Customer request");
    await input.press("Enter");
    await p.getByText("Saved", { exact: true }).waitFor();
  }

  // 2) StaffUsersView baseline check: same clean dismiss + blank rejection behavior.
  await p.goto("/staff/users");
  await role("Admin");
  const roleSelect = p.getByLabel(/Role for Maya/);
  await roleSelect.waitFor();
  const beforeUserRaw = await p.evaluate(() => localStorage.septem_demo_db_v1);
  const saveRoleBtn = roleSelect.locator("..").getByRole("button", { name: "Save" });
  assert.ok(await saveRoleBtn.isDisabled());
  const originalRole = await roleSelect.inputValue();
  await roleSelect.selectOption("customer");
  assert.ok(await saveRoleBtn.isEnabled());
  await roleSelect.selectOption(originalRole);
  assert.ok(await saveRoleBtn.isDisabled());
  await roleSelect.selectOption("customer");

  {
    await saveRoleBtn.press("Enter");
    const dialog = p.getByRole("dialog");
    assert.equal(await dialog.isVisible(), true);
    const input = dialog.getByRole("textbox");
    assert.equal(await input.evaluate((el) => el === document.activeElement), true);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await saveRoleBtn.evaluate((el) => el === document.activeElement), true);
    assert.equal(await p.getByText(/Enter a reason for the role change/).count(), 0);
    assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), beforeUserRaw);
    await saveRoleBtn.click();
    await input.fill("   ");
    await input.press("Enter");
    await dialog.getByText(/Enter a reason for the role change/).waitFor();
    assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), beforeUserRaw);
    await input.press("Escape");
  }
});

test("C06 legacy Paid stays unverified after reload and hides migration notes from customers", async (t) => {
  const { p, role } = await session(t);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const id = await p.evaluate(() => {
    const db = JSON.parse(localStorage.septem_demo_db_v1);
    delete db.trades;
    delete db.audit;
    db.version = 1;
    db.orders[1].status = "paid";
    localStorage.septem_demo_db_v1 = JSON.stringify(db);
    return db.orders[1].id;
  });
  await p.goto("/orders/detail?id=" + id);
  const notice = p.getByText(/Migrated order · Original status: Paid/);
  await notice.waitFor();
  await p.reload();
  await notice.waitFor();
  assert.equal(await notice.count(), 1);
  await role("Customer");
  await p.reload();
  await p.getByText("Amount paid: Unverified").waitFor();
  assert.equal(await notice.count(), 0);
});

test("A04 E04 internal staff notes stay hidden from customers and clearly labeled for staff", async (t) => {
  const { p, role } = await session(t, 1280, 820);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const statusSelect = p.getByLabel("Status for SP-20261224-A102");
  await statusSelect.waitFor();
  const bar = statusSelect.locator("../..");
  const noteInput = bar.locator('input[type="text"]');
  assert.match((await noteInput.getAttribute("placeholder")) ?? "", /hidden from customers/i);
  const label = bar.getByText("Internal staff note · Hidden from customers", { exact: true });
  await noteInput.fill("Internal escalation: verify weekend slot");
  assert.equal(await label.isVisible(), true);
  await label.click();
  assert.equal(await noteInput.evaluate((el) => el === document.activeElement), true);
  await bar.getByRole("button", { name: "Update Order" }).click();
  await bar.getByText("Saved", { exact: true }).waitFor();

  await p.setViewportSize({ width: 360, height: 800 });
  await p.reload();
  await openA102(p);
  await label.waitFor();
  assert.equal(await noteInput.inputValue(), "Internal escalation: verify weekend slot");
  assert.equal(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), true);

  // Staff viewing the order detail sees a clear Staff-Only internal label (never misleading "Staff Update").
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Internal escalation: verify weekend slot").waitFor();
  await p.getByText(/Internal Note \(Staff Only · Hidden from Customer\)/).waitFor();
  assert.equal(await p.getByText("Staff Update").count(), 0);

  // Customer viewing the same detail page (and after reload) sees no internal note or label.
  await role("Customer");
  await p
    .getByText(/SP-20261224-A102/)
    .first()
    .waitFor();
  assert.equal(await p.getByText("Internal escalation: verify weekend slot").count(), 0);
  assert.equal(await p.getByText(/Internal Note|Staff Update/).count(), 0);
  await p.reload();
  await p
    .getByText(/SP-20261224-A102/)
    .first()
    .waitFor();
  assert.equal(await p.getByText("Internal escalation: verify weekend slot").count(), 0);
  assert.equal(await p.getByText(/Internal Note|Staff Update/).count(), 0);
});

test("A05 exempt progress skips Paid and stays synced across list, detail, and staff views", async (t) => {
  const { p, role } = await session(t, 1280, 820);

  // Regular non-exempt order (B408) still shows the 4-step progress bar including Paid.
  await p.goto("/orders/detail?id=demo-order-408");
  await p
    .getByText(/SP-20261222-B408/)
    .first()
    .waitFor();
  const regularProgress = p.getByRole("list", { name: "Order progress" });
  await regularProgress.waitFor();
  assert.equal(await regularProgress.getByRole("listitem").count(), 4);
  assert.equal(await regularProgress.getByText("Paid", { exact: true }).count(), 1);

  // Turn A102 into an approved, customer-confirmed exempt order and start service.
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const panel = p
    .locator("section")
    .filter({ has: p.getByPlaceholder("Unit price") })
    .last();
  await panel.getByPlaceholder("USD").fill("0");
  await panel.getByPlaceholder("Unit price").fill("0");
  for (const reason of await panel.locator("select").all())
    await reason.selectOption("Negotiated Price");
  await panel.getByPlaceholder("Reason for entire zero-price order").fill("Promo comp");
  await panel.getByRole("button", { name: "Publish quote" }).click();
  await panel.getByText(/Awaiting zero-price approval/).waitFor();

  await role("Admin");
  const approvePanel = p.locator("section").filter({ hasText: "Promo comp" }).last();
  await approvePanel.getByLabel("Approval note").fill("Verified comp");
  await approvePanel.getByRole("button", { name: /Approve zero-price quote v1/ }).click();
  await p.getByText("No payment required").first().waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const statusSelect = p.getByLabel("Status for SP-20261224-A102");
  await statusSelect.selectOption("in_progress");
  await statusSelect.locator("../..").getByRole("button", { name: "Update Order" }).click();
  await statusSelect.locator("../..").getByText("Saved", { exact: true }).waitFor();

  // Staff console shows No Payment Required badge even after starting service (QuotePanel hidden).
  await p.reload();
  await p.getByText("No Payment Required", { exact: true }).first().waitFor();

  // Customer order list shows No Payment Required badge.
  await role("Customer");
  await p.goto("/orders");
  await p.getByText("No Payment Required", { exact: true }).first().waitFor();

  // Customer order detail shows No Payment Required and 3-step progress bar skipping Paid.
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("No Payment Required", { exact: true }).first().waitFor();
  const exemptProgress = p.getByRole("list", { name: "Order progress" });
  await exemptProgress.waitFor();
  assert.equal(await exemptProgress.getByRole("listitem").count(), 3);
  assert.equal(await exemptProgress.getByText("Paid", { exact: true }).count(), 0);
  assert.equal(await exemptProgress.getByText("In Progress", { exact: true }).count(), 1);
  assert.equal(await exemptProgress.getByText("Completed", { exact: true }).count(), 1);
});

test("B05 dynamic tier options render quotes and HTML characters safely without XSS", async (t) => {
  const { p } = await session(t, 1280, 820);
  const specialName = 'Tier "Pro" <img src=x onerror="window.__b05Xss=1">';
  const specialDesc = 'Notes "quoted" & <b>literal</b>';
  const escapeAttr = (s) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  await p.route(/\/products\/11\/?$/, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const injected = html.replace(/id="tier-config"([^>]*)data-groups="([^"]*)"/, (_, mid, raw) => {
      const decoded = raw
        .replace(/&#34;|&quot;/g, '"')
        .replace(/&#38;|&amp;/g, "&")
        .replace(/&#60;|&lt;/g, "<")
        .replace(/&#62;|&gt;/g, ">");
      const groups = JSON.parse(decoded);
      groups[1].options[0] = {
        ...groups[1].options[0],
        name: specialName,
        desc: specialDesc,
        price: 77,
      };
      return `id="tier-config"${mid}data-groups="${escapeAttr(JSON.stringify(groups))}"`;
    });
    await route.fulfill({ response, body: injected });
  });

  await p.goto("/products/11");
  await p.locator("#role-select").selectOption("1");
  const firstBtn = p.locator("#level-buttons button").first();
  await firstBtn.waitFor();

  assert.equal(await p.locator("#level-buttons img").count(), 0);
  assert.equal(await p.evaluate(() => window.__b05Xss), undefined);
  assert.equal(await firstBtn.textContent(), specialName);
  assert.equal(await firstBtn.getAttribute("data-name"), specialName);
  assert.equal(await firstBtn.getAttribute("data-desc"), specialDesc);
  assert.equal(await p.locator("#tier-price").innerText(), "$77.00");
});
test("E02 only the current quote task matches, including before and after approval", async (t) => {
  const { p, role } = await session(t, 390, 844);
  await p.goto("/staff/orders");
  await role("Admin");
  const card = p
    .locator("details")
    .filter({ has: p.locator("summary").filter({ hasText: "SP-20261224-A102" }) });
  await card.waitFor();
  const task = p.getByRole("combobox", { name: "Quote task", exact: true });
  assert.equal(await task.count(), 1);
  const checkTask = async (value, visible) => {
    await task.selectOption(value);
    assert.equal(await card.isVisible(), visible, value);
  };
  await checkTask("quote", true);
  const search = p.getByPlaceholder(/Search Order ID/);
  await search.fill("B408");
  await p.getByText("No matching orders found.").waitFor();
  await search.fill("a102");
  await openA102(p);
  const panel = card
    .locator("section")
    .filter({ has: p.getByPlaceholder("Unit price") })
    .last();
  await panel.getByPlaceholder("USD").fill("0");
  await panel.getByPlaceholder("Unit price").fill("0");
  await checkTask("approval", false);
  await checkTask("quote", true);
  assert.equal(await panel.getByPlaceholder("Unit price").inputValue(), "0");
  for (const reason of await panel.locator("select").all())
    await reason.selectOption("Negotiated Price");
  await panel.getByPlaceholder("Reason for entire zero-price order").fill("Prize");
  await panel.getByRole("button", { name: "Publish quote" }).click();
  await card.waitFor({ state: "hidden" });
  await checkTask("confirm", false);
  await checkTask("approval", true);
  await panel.getByLabel("Approval note").fill("Verified");
  await panel.getByRole("button", { name: /Approve zero/ }).click();
  await card.waitFor({ state: "hidden" });
  await checkTask("confirm", true);
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();
  await role("Support");
  await p.goto("/staff/orders");
  await card.waitFor();
  await checkTask("confirm", false);
  await checkTask("all", true);
});
test("E05 shared handoff history and admin-only role events", async (t) => {
  const { p, role } = await session(t, 390, 844);
  await p.goto("/staff/users");
  await role("Admin");
  const select = p.getByLabel(/Role for Kai/);
  await select.selectOption("customer");
  await select.locator("..").getByRole("button", { name: "Save" }).click();
  const reason = p.getByRole("dialog").getByRole("textbox");
  await reason.fill("Roster rotation");
  await reason.press("Enter");
  await p.getByText("Saved", { exact: true }).waitFor();
  await p.goto("/staff/orders");
  await openA102(p);
  const history = p.getByText("Order history", { exact: true }).filter({ visible: true });
  await history.click();
  await p.getByText("No events recorded yet.").waitFor();
  await p.getByLabel(/Internal staff note for SP-20261224-A102/).fill("Weekend handoff");
  await p.getByRole("button", { name: "Update Order" }).click();
  await p.getByText("Weekend handoff", { exact: true }).waitFor();
  await p.getByPlaceholder("Unit price").fill("31");
  await p.getByRole("button", { name: "Publish quote" }).click();
  await p.getByText("Quote published", { exact: true }).waitFor();
  await p.getByText(/89\.00 \+ TBD.*120\.00/).waitFor();
  const globalHistory = p.getByText("All activity", { exact: true });
  await globalHistory.click();
  await p.getByText("Roster rotation", { exact: true }).waitFor();
  await p.getByText("Role changed", { exact: true }).waitFor();
  await role("Support");
  await p.getByRole("button", { name: /DEMO · SUPPORT/ }).waitFor();
  await globalHistory.waitFor({ state: "detached" });
  if (!(await history.isVisible())) await openA102(p);
  if (!(await history.evaluate((el) => el.parentElement.open))) await history.click();
  await p.getByText("Weekend handoff", { exact: true }).waitFor();
  assert.equal(await p.getByText("Roster rotation").count(), 0);
  await role("Customer");
  await p.getByText("Access Denied", { exact: true }).waitFor();
  assert.equal(await p.getByText("Weekend handoff").count(), 0);
});
test("E06 filters keep drafts, refresh and identity changes require a decision", async (t) => {
  const { p, role, demo } = await session(t, 1280, 820);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const price = p.getByPlaceholder("Unit price");
  const note = p.getByLabel(/Internal staff note for SP-20261224-A102/);
  const original = await note.inputValue();
  await price.fill("37");
  const search = p.getByPlaceholder(/Search Order ID/);
  await search.fill("B408");
  await search.clear();
  assert.equal(await price.inputValue(), "37");
  await p.getByRole("button", { name: "Paid", exact: true }).click();
  await p.getByRole("button", { name: "All", exact: true }).click();
  assert.equal(await price.inputValue(), "37");
  const refresh = p.getByRole("button", { name: "Refresh", exact: true });
  let prompts = 0;
  p.on("dialog", async (d) => {
    prompts++;
    if (d.type() === "beforeunload") await d.dismiss();
    else if (prompts === 4) await d.accept();
    else await d.dismiss();
  });
  await refresh.click();
  assert.equal(prompts, 1);
  assert.equal(await price.inputValue(), "37");
  await role("Admin");
  assert.equal(prompts, 2);
  assert.equal(await demo.getAttribute("aria-label"), "DEMO · SUPPORT");
  await p.getByRole("button", { name: "Discard", exact: true }).click();
  await note.fill("Private draft");
  const [warning] = await Promise.all([
    p.waitForEvent("dialog"),
    p.evaluate(() => location.reload()),
  ]);
  assert.equal(warning.type(), "beforeunload");
  assert.equal(prompts, 3);
  assert.equal(await note.inputValue(), "Private draft");
  await role("Admin");
  assert.equal(prompts, 4);
  await p.getByRole("button", { name: /DEMO · ADMIN/ }).waitFor();
  if (!(await note.isVisible())) await openA102(p);
  assert.equal(await note.inputValue(), original);
  assert.equal(await price.inputValue(), "");
  await refresh.click();
  assert.equal(prompts, 4);
});

test("E06 explicit refresh discards quote drafts, clean forms do not prompt", async (t) => {
  const { p, role } = await session(t, 390, 844);
  await p.goto("/staff/orders");
  await role("Admin");
  await openA102(p);
  const price = p.getByPlaceholder("Unit price");
  const refresh = p.getByRole("button", { name: "Refresh", exact: true });
  let prompts = 0;
  p.on("dialog", async (d) => {
    prompts++;
    if (prompts === 1) await d.accept();
    else await d.dismiss();
  });
  await price.fill("52");
  await refresh.click();
  assert.equal(prompts, 1);
  if (!(await price.isVisible())) await openA102(p);
  assert.equal(await price.inputValue(), "");
  await price.fill("31");
  await p.getByRole("button", { name: "Publish quote" }).click();
  await p
    .getByText(/Final confirmation required/)
    .first()
    .waitFor();
  await refresh.click();
  assert.equal(prompts, 1);
  await p.goto("/staff/users");
  const select = p.getByLabel(/Role for Maya/);
  await select.selectOption("customer");
  await refresh.click();
  assert.equal(prompts, 2);
  assert.equal(await select.inputValue(), "customer");
  await select.selectOption("support");
  await refresh.click();
  assert.equal(prompts, 2);
});

test("F selections keep prices and labels from the mobile bar through checkout", async (t) => {
  const { p } = await session(t);
  const expected = [];
  async function add(id, name, unit, count = 1) {
    const amount = unit === null ? "TBD" : "$" + (unit * count).toFixed(2);
    assert.equal(
      await p
        .locator("#tier-price")
        .textContent()
        .then((x) => x.trim()),
      amount,
    );
    assert.equal(await p.locator("#quick-price").textContent(), amount);
    assert.equal(
      await p.locator("#quick-option").textContent(),
      (count > 1 ? count + " × " : "") + name,
    );
    const button = p.locator("#btn-add-to-cart");
    await button.click();
    await button.filter({ hasText: /Added/ }).waitFor();
    expected.push([id, name, "", unit ?? 0, count, unit === null]);
  }
  await p.goto("/products/1");
  await p.locator(".tier-btn").nth(1).click();
  await add(1, "Clear + Mastery Notes", 129);
  await p.locator(".tier-btn").nth(2).click();
  await add(1, "Full Roster Review", null);
  await p.goto("/products/11");
  await p.locator("#role-select").selectOption("1");
  await p.locator("#level-buttons button").nth(1).click();
  await add(11, "Mender (Support) · Advanced", 44);
  await p.goto("/products/15");
  await p.locator('[data-upgrade-start="0"][data-tier-index="4"]').click();
  assert.equal(await p.locator("#quick-price").textContent(), "$175.00");
  await p.locator("#weapon-start").selectOption("2");
  await add(15, "Stage II · Tempered → Stage V · Sovereign", 150);
  await p.goto("/products/19");
  await p.locator('[data-stack-size="100"]').last().click();
  await p.locator("#stack-count").selectOption("3");
  await add(19, "Fuel Pack (x100)", 0.5, 3);
  await p.goto("/products/18");
  const zone = p.locator(".zone-card").first();
  await zone.locator(".zone-tier-btn").nth(1).click();
  assert.equal(await zone.locator(".zone-price").innerText(), "$35");
  await zone.locator("[data-zone-add]").click();
  await zone.locator("[data-zone-add]").filter({ hasText: /Added/ }).waitFor();
  expected.push([18, "Rank 11–20 Route", "Outer Basin", 35, 1, false]);
  const readLines = async (orders) =>
    p.evaluate((placed) => {
      const db = JSON.parse(localStorage.septem_demo_db_v1);
      const lines = placed
        ? db.orders.find((o) => o.character_name === "FixtureF").order_items
        : db.carts[db.activeUserId];
      return lines
        .filter((l) => l.tier_name !== "Clear Coaching")
        .map((l) => [l.product_id, l.tier_name, l.zone_name, l.unit_price, l.quantity, l.is_quote]);
    }, orders);
  assert.deepEqual(await readLines(false), expected);
  for (const path of ["/cart", "/checkout"]) {
    await p.goto(path);
    await p
      .getByText(/Mastery Notes/)
      .first()
      .waitFor();
    for (const [, name] of expected)
      assert.ok((await p.locator("body").innerText()).includes(name), name);
    assert.match(await p.locator("body").innerText(), /448\.50\s*\+\s*TBD/);
  }
  await p.fill("#character-name", "FixtureF");
  await p.fill("#discord-username", "fixture.demo");
  await p.getByRole("button", { name: "Place Order" }).click();
  await p.waitForURL(/orders\/detail/);
  assert.deepEqual(await readLines(true), expected);
});

test("bundle avoids leveling instructions and account labels focus their fields", async (t) => {
  const { p } = await session(t);
  await p.goto("/products/4");
  await p.getByRole("heading", { name: "Citadel Run Bundle" }).first().waitFor();
  assert.equal(await p.getByText(/Include your target job and current level/).count(), 0);
  await p.goto("/account");
  for (const name of ["Display Name", "Contact Handle"]) {
    await p.locator("label").filter({ hasText: name }).click();
    const input = p.getByRole("textbox", { name, exact: true });
    assert.ok(await input.evaluate((el) => document.activeElement === el));
  }
});

test("F guide and hidden pages have no purchase controls", async (t) => {
  const { p } = await session(t);
  for (const [id, label] of [
    [3, /Service comparison guide/i],
    [99, /currently unavailable/i],
  ]) {
    await p.goto("/products/" + id);
    await p.getByText(label).first().waitFor();
    assert.equal(
      await p
        .locator("#btn-buy-now,#btn-add-to-cart,#quick-buy,[data-zone-add],[data-zone-buy]")
        .count(),
      0,
    );
  }
});

test("F isolated add-on fixture requires one choice and replaces the previous choice", async (t) => {
  const { p } = await session(t);
  await p.goto("/products/1");
  await p.evaluate(() => {
    const panel = document.querySelector("#product-order-panel");
    panel.dataset.minAddon = "5";
    for (const price of [5, 10]) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "addon-box";
      input.dataset.price = String(price);
      input.dataset.name = "Extra " + price;
      panel.prepend(input);
    }
  });
  await p.locator(".tier-btn").first().click();
  assert.equal(await p.locator("#quick-price").textContent(), "From $94.00");
  await p.locator("#btn-add-to-cart").click();
  await p.locator("#addon-warning").waitFor();
  await p.locator('.addon-box[data-price="5"]').check();
  await p.locator('.addon-box[data-price="10"]').check();
  assert.equal(await p.locator(".addon-box:checked").count(), 1);
  assert.equal(await p.locator("#quick-price").textContent(), "$99.00");
  assert.equal(await p.locator("#quick-option").textContent(), "Clear Coaching · Extra 10");
});

test("C04 subtotal mismatch ($999 vs $89+$31) enters read-only protection without rendering $999", async (t) => {
  const { p } = await session(t);
  await p.goto("/orders");
  await p.getByText("SP-20261224-A102").waitFor();
  const tamperedRaw = await p.evaluate(() => {
    const db = JSON.parse(localStorage.septem_demo_db_v1);
    const order = db.orders.find((o) => o.id === "demo-order-102");
    order.order_items[1].unit_price = 31;
    order.order_items[1].price_confirmed = true;
    order.has_quote_items = false;
    order.subtotal = 999;
    const raw = JSON.stringify(db);
    localStorage.septem_demo_db_v1 = raw;
    return raw;
  });
  await p.reload();
  await p.getByText(/Invalid demo data/i).waitFor();
  const bodyText = await p.locator("body").innerText();
  assert.equal(bodyText.includes("$999"), false);
  assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), tamperedRaw);
});

test("C02 cancelling an unpaid order and editing notes keeps Amount paid at $0.00 across views", async (t) => {
  const { p, role } = await session(t, 1280, 820);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByLabel("Status for SP-20261224-A102").selectOption("cancelled");
  await card.getByRole("button", { name: "Update Order" }).click();
  const dialog = p.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Customer requested cancellation");
  await dialog.getByRole("textbox").press("Enter");
  await p.getByText("Saved", { exact: true }).waitFor();
  await card.getByText("Amount paid: $0.00").waitFor();

  // Updating internal note on the cancelled unpaid order keeps Amount paid: $0.00 across reload.
  await card.getByLabel(/Internal staff note/i).fill("Follow-up logged");
  await card.getByRole("button", { name: "Update Order" }).click();
  await p.getByText("Saved", { exact: true }).waitFor();
  await p.reload();
  await openA102(p);
  await p
    .locator("details", { hasText: "SP-20261224-A102" })
    .getByText("Amount paid: $0.00")
    .waitFor();

  // Customer detail view agrees: Amount paid: $0.00 (never Unverified).
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Amount paid: $0.00").waitFor();
});

test("search can retry, restore focus and restart keyboard selection without refetching", async (t) => {
  const { p, demo, open } = await session(t, 1280, 820);
  let requests = 0;
  await p.route("**/search-index.json", (route) => {
    requests++;
    return requests === 1 ? route.fulfill({ status: 503 }) : route.continue();
  });
  await p.goto("/products/1");
  await open();
  await p.keyboard.press("Escape");
  assert.equal(await demo.getAttribute("aria-expanded"), "false");
  assert.ok(await demo.evaluate((el) => el === document.activeElement));
  const trigger = p.getByRole("button", { name: "Search services" });
  await trigger.click();
  const dialog = p.getByRole("dialog", { name: "Search services" });
  const input = dialog.getByRole("textbox");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await dialog.getByRole("link").nth(1).waitFor();
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await input.press("ArrowDown");
  await input.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate((el) => el === document.activeElement));
  await p.keyboard.press("Control+k");
  await input.waitFor();
  await p.mouse.click(8, 8);
  await dialog.waitFor({ state: "hidden" });
  await trigger.click();
  await input.press("ArrowDown");
  await input.fill("Citadel Run Bundle");
  await dialog.locator('a[href="/products/4"]').first().waitFor();
  assert.equal(requests, 2);
  await input.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await p.waitForURL("**/products/4");
});

test("related services have named keyboard controls and support reduced motion", async (t) => {
  const { p } = await session(t);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.goto("/products/1");
  const carousel = p.getByRole("region", { name: "Services", exact: true });
  await carousel.scrollIntoViewIfNeeded();
  const next = p.getByRole("button", { name: "Next services" });
  const prev = p.getByRole("button", { name: "Previous services" });
  await carousel.locator("xpath=..").locator("span > svg.text-indigo-200").waitFor();
  const item = carousel.getByRole("group").first();
  assert.ok(await item.getAttribute("aria-label"));
  const start = await item.evaluate((el) => el.getBoundingClientRect().x);
  const duration = await next.evaluate((el) => getComputedStyle(el).transitionDuration);
  assert.ok(Number.parseFloat(duration) < 0.001);
  await next.press("Enter");
  await p.waitForFunction(
    (x) =>
      Math.abs(
        document.querySelector('[data-slot="carousel-item"]').getBoundingClientRect().x - x,
      ) > 200,
    start,
  );
  await prev.press("Enter");
  await p.waitForFunction(
    (x) =>
      Math.abs(
        document.querySelector('[data-slot="carousel-item"]').getBoundingClientRect().x - x,
      ) < 2,
    start,
  );
});

test("3A upgrades a v3 staff snapshot once and keeps unknown amounts private to the right view", async (t) => {
  const { p, role } = await session(t);
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const id = await p.evaluate(() => {
    const db = JSON.parse(localStorage.septem_demo_db_v1);
    db.version = 3;
    for (const trade of db.trades) {
      trade.payment = trade.fulfillment === "pending" ? "unpaid" : "unverified";
      delete trade.paymentEvidence;
      delete trade.migratedStatus;
    }
    localStorage.septem_demo_db_v1 = JSON.stringify(db);
    return db.orders[1].id;
  });
  await p.goto(`/orders/detail?id=${id}`);
  const note = p.getByText(/Migrated order · Original status: In progress/);
  await note.waitFor();
  const saved = await p.evaluate(() => localStorage.septem_demo_db_v1);
  assert.equal(JSON.parse(saved).version, 4);
  await p.reload();
  await note.waitFor();
  assert.equal(await p.evaluate(() => localStorage.septem_demo_db_v1), saved);
  await role("Customer");
  await p.getByText("Amount paid: Unverified").waitFor();
  assert.equal(await note.count(), 0);
});

test("3D staff console records split payments, resolves correction request, approves Admin exception start, and requires full balance before completion", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Support quotes A102 ($89 + $31 = $120); Customer confirms final price
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByRole("textbox", { name: /Team Scrim Strategy Lab/ }).fill("31");
  await card.getByRole("button", { name: "Publish quote" }).click();
  await card.getByText(/Final confirmation required/).waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  // 2) Support records $50 partial payment (amount + channel only; blank reference & note)
  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const paySection = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await paySection.getByLabel("Amount (USD)").fill("50");
  await paySection.getByRole("button", { name: "Record Payment" }).click();
  await card.getByText("Partial · $50.00 paid").waitFor();
  await paySection.getByText("Remaining: $70.00").waitFor();

  // Support cannot see Approve Exception Start; Support submits a correction request
  assert.equal(
    await paySection.getByRole("button", { name: "Approve Exception Start" }).count(),
    0,
  );
  await paySection.getByRole("button", { name: "Request correction" }).click();
  const reqDialog = p.getByRole("dialog");
  await reqDialog.getByRole("textbox").fill("Double-checking bank transfer");
  await reqDialog.getByRole("button", { name: "Submit request" }).click();
  await card.getByText("Correction Pending").waitFor();

  // 3) Admin rejects the correction request, then approves Exception Start with a reason
  await role("Admin");
  const adminPay = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await adminPay.getByRole("button", { name: "Reject request" }).click();
  const rejDialog = p.getByRole("dialog");
  await rejDialog.getByRole("textbox").fill("Transfer verified");
  await rejDialog.getByRole("button", { name: "Reject request" }).click();

  await adminPay.getByRole("button", { name: "Approve Exception Start" }).click();
  const exDialog = p.getByRole("dialog");
  await exDialog.getByRole("textbox").fill("Approved VIP kickoff with balance due");
  await exDialog.getByRole("button", { name: "Approve & Start" }).click();
  await adminPay.getByText(/Approved VIP kickoff with balance due/).waitFor();

  // Option A: while $70 remains unpaid, Completed option is disabled and reversal buttons are gone
  const statusSelect = card.getByLabel("Status for SP-20261224-A102");
  assert.equal(await statusSelect.inputValue(), "in_progress");
  assert.equal(await statusSelect.locator('option[value="completed"]').isDisabled(), true);
  assert.equal(await adminPay.getByRole("button", { name: "Reverse receipt" }).count(), 0);

  // 4) Collect remaining $70 using Fill remaining -> stays In Progress, Completed now enabled
  await adminPay.getByRole("button", { name: /Fill remaining/ }).click();
  await adminPay.getByRole("button", { name: "Record Payment" }).click();
  await adminPay.getByText("Paid: $120.00").waitFor();
  assert.equal(await statusSelect.inputValue(), "in_progress");
  assert.equal(await statusSelect.locator('option[value="completed"]').isDisabled(), false);

  await statusSelect.selectOption("completed");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved").waitFor();

  // 5) Reload and switch to Customer: Paid $120.00 persists and internal exception/correction notes stay hidden
  await p.reload();
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Amount paid: $120.00").waitFor();
  assert.equal(await p.getByText(/Approved VIP kickoff/).count(), 0);
  assert.equal(await p.getByText(/Double-checking bank transfer/).count(), 0);
});

test("3E customer list and detail views show partial payment, balance, public reversal summary, exception-start progress, and hide all internal fields", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Support quotes A102 ($89 + $31 = $120); Customer confirms final price
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByRole("textbox", { name: /Team Scrim Strategy Lab/ }).fill("31");
  await card.getByRole("button", { name: "Publish quote" }).click();
  await card.getByText(/Final confirmation required/).waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  // 2) Support records misentered $80 with internal ref & note, then requests correction
  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const paySection = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await paySection.getByLabel("Amount (USD)").fill("80");
  await paySection.getByLabel("Simulated channel").selectOption("Card (Demo)");
  await paySection.getByLabel("External reference (optional)").fill("REF-SECRET-80");
  await paySection.getByLabel("Internal note (optional)").fill("Internal note 80");
  await paySection.getByRole("button", { name: "Record Payment" }).click();
  await card.getByText("Partial · $80.00 paid").waitFor();

  await paySection.getByRole("button", { name: "Request correction" }).click();
  const reqDialog = p.getByRole("dialog");
  await reqDialog.getByRole("textbox").fill("Entered wrong amount internal");
  await reqDialog.getByRole("button", { name: "Submit request" }).click();
  await card.getByText("Correction Pending").waitFor();

  // 3) Customer checks /orders list and /orders/detail at mobile 390px while correction is pending
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders");
  const a102Row = p.locator("a", { hasText: "SP-20261224-A102" });
  await a102Row.getByText("Partial · $80.00 paid").waitFor();
  await a102Row.getByText("Paid $80.00 · Balance due $40.00").waitFor();
  // Legacy unverified order (B408) shows Paid: Unverified without balance due
  const b408Row = p.locator("a", { hasText: "SP-20261222-B408" });
  await b408Row.getByText("Paid: Unverified").waitFor();
  assert.equal(await b408Row.getByText(/Balance due/).count(), 0);
  assert.equal(await p.getByText("Correction Pending").count(), 0);

  await a102Row.click();
  await p.getByText("Amount paid: $80.00").waitFor();
  await p.getByText("Remaining balance: $40.00").waitFor();
  const pendingSummary = p.getByRole("region", { name: "Payment summary" });
  await pendingSummary.getByText("Payment Summary · Partially Paid").waitFor();
  await pendingSummary.getByText("+$80.00").waitFor();
  for (const secret of [
    "REF-SECRET-80",
    "Internal note 80",
    "Entered wrong amount internal",
    "Correction Pending",
    "Maya",
  ]) {
    assert.equal(await p.getByText(secret).count(), 0, `Detail leaked ${secret}`);
  }

  // 4) Admin reverses $80, Support re-records $50 linking reversed receipt, Admin approves Exception Start
  await p.setViewportSize({ width: 1280, height: 900 });
  await role("Admin");
  await p.goto("/staff/orders");
  await openA102(p);
  const adminPay = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await adminPay.getByRole("button", { name: "Approve & Reverse" }).click();
  const revDialog = p.getByRole("dialog");
  await revDialog.getByRole("textbox").fill("Admin reversal private reason");
  await revDialog.getByRole("button", { name: "Approve & Reverse" }).click();
  await adminPay.getByText("Paid: $0.00").waitFor();

  await role("Support");
  const supportPay = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await supportPay.getByLabel("Amount (USD)").fill("50");
  await supportPay.getByLabel("Simulated channel").selectOption("Card (Demo)");
  await supportPay.getByLabel("External reference (optional)").fill("REF-SECRET-80");
  await supportPay.getByLabel("Internal note (optional)").fill("Corrected receipt note");
  const linkSelect = supportPay.getByLabel(/Link reversed receipt/);
  const reversedOptVal = await linkSelect.locator("option").nth(1).getAttribute("value");
  await linkSelect.selectOption(reversedOptVal);
  await supportPay.getByRole("button", { name: "Record Payment" }).click();
  await card.getByText("Partial · $50.00 paid").waitFor();

  await role("Admin");
  const adminPay2 = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await adminPay2.getByRole("button", { name: "Approve Exception Start" }).click();
  const exDialog = p.getByRole("dialog");
  await exDialog.getByRole("textbox").fill("VIP kickoff private reason");
  await exDialog.getByRole("button", { name: "Approve & Start" }).click();
  await adminPay2.getByText(/VIP kickoff private reason/).waitFor();

  // 5) Customer checks /orders and /orders/detail at 390px (including reload) during exception-started In Progress
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders");
  await a102Row.getByText("In Progress").waitFor();
  await a102Row.getByText("Partial · $50.00 paid").waitFor();
  await a102Row.getByText("Paid $50.00 · Balance due $70.00").waitFor();

  await p.goto("/orders/detail?id=demo-order-102");
  await p.reload();
  await p.getByText("Partial · $50.00 paid").waitFor();
  await p.getByText("Amount paid: $50.00").waitFor();
  await p.getByText("Remaining balance: $70.00").waitFor();

  const progress = p.getByRole("list", { name: "Order progress" });
  assert.equal(await progress.getByRole("listitem").count(), 4);
  assert.equal(await progress.getByText("Partially Paid", { exact: true }).count(), 1);
  assert.equal(await progress.getByText("Paid", { exact: true }).count(), 0);

  const summary = p.getByRole("region", { name: "Payment summary" });
  await summary
    .getByText("Service is in progress. Remaining balance due before completion: $70.00.")
    .waitFor();
  const rows = summary.getByRole("listitem");
  assert.equal(await rows.count(), 3);
  await rows.nth(0).getByText("+$80.00").waitFor();
  await rows.nth(0).getByText("Reversed", { exact: true }).waitFor();
  await rows.nth(1).getByText("−$80.00").waitFor();
  await rows.nth(1).getByText("Payment adjustment (reversal)").waitFor();
  await rows.nth(2).getByText("+$50.00").waitFor();

  for (const secret of [
    "REF-SECRET-80",
    "Internal note 80",
    "Entered wrong amount internal",
    "Admin reversal private reason",
    "Corrected receipt note",
    "VIP kickoff private reason",
    "Maya",
    "Alex",
    "Exception start",
    "Correction Pending",
  ]) {
    assert.equal(await p.getByText(secret).count(), 0, `Customer view leaked ${secret}`);
  }
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    "No horizontal overflow at 390px",
  );

  // 6) Admin collects final $70 and marks Completed -> Customer sees Paid in full & 4-step Paid reached
  await p.setViewportSize({ width: 1280, height: 900 });
  await role("Admin");
  await p.goto("/staff/orders");
  await openA102(p);
  const adminPay3 = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await adminPay3.getByRole("button", { name: /Fill remaining/ }).click();
  await adminPay3.getByRole("button", { name: "Record Payment" }).click();
  await adminPay3.getByText("Paid: $120.00").waitFor();
  const statusSelect = card.getByLabel("Status for SP-20261224-A102");
  await statusSelect.selectOption("completed");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved", { exact: true }).waitFor();

  await role("Customer");
  await p.goto("/orders");
  await a102Row.getByText("Completed").waitFor();
  await a102Row.getByText("Paid in full ($120.00)").waitFor();
  assert.equal(await a102Row.getByText(/Partial/).count(), 0);

  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Amount paid: $120.00").waitFor();
  await p.getByText("Remaining balance: $0.00").waitFor();
  const finalSummary = p.getByRole("region", { name: "Payment summary" });
  await finalSummary.getByText("Payment Summary · Paid in Full").waitFor();
  assert.equal(await progress.getByText("Paid", { exact: true }).count(), 1);
  assert.equal(await progress.getByText("Partially Paid", { exact: true }).count(), 0);
  assert.equal(await p.getByText("VIP kickoff private reason").count(), 0);
});

test("4D C01 customer self-cancels an unpaid unstarted order directly with a required reason", async (t) => {
  const { p, role } = await session(t, 390, 844);
  await p.goto("/orders/detail?id=demo-order-102");
  await role("Customer");

  const cancelSection = p.getByRole("region", { name: "Cancellation status" });
  await cancelSection.getByRole("button", { name: "Cancel Order" }).click();
  const dialog = p.getByRole("dialog");
  await dialog.getByRole("textbox").fill("   ");
  await dialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await dialog.getByText("Enter a cancellation reason.").waitFor();

  await dialog.getByRole("textbox").fill("Schedule conflict");
  await dialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await p.getByText("Cancelled", { exact: true }).first().waitFor();
  await p.getByText("Amount paid: $0.00").waitFor();
  assert.equal(await p.getByText(/Remaining balance/).count(), 0);
  assert.equal(await cancelSection.getByRole("button", { name: "Cancel Order" }).count(), 0);
});

test("4D C02-C03 in-progress paid order enforces halt before completion, supports withdraw and re-request, freezes transitions, and hides internal halt notes", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Quote A102 ($120), Customer confirms, Support records full payment & starts service
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByRole("textbox", { name: /Team Scrim Strategy Lab/ }).fill("31");
  await card.getByRole("button", { name: "Publish quote" }).click();
  await card.getByText(/Final confirmation required/).waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const paySection = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await paySection.getByRole("button", { name: /Fill remaining/ }).click();
  await paySection.getByRole("button", { name: "Record Payment" }).click();
  await paySection.getByText("Paid: $120.00").waitFor();

  const statusSelect = card.getByLabel("Status for SP-20261224-A102");
  await statusSelect.selectOption("in_progress");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved", { exact: true }).waitFor();

  // 2) Customer requests cancellation, withdraws it, then submits a second request at 390px
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  const cancelSection = p.getByRole("region", { name: "Cancellation status" });
  assert.equal(await cancelSection.getByRole("button", { name: "Cancel Order" }).count(), 0);
  await cancelSection.getByRole("button", { name: "Request Cancellation" }).click();
  const reqDialog1 = p.getByRole("dialog");
  await reqDialog1.getByRole("textbox").fill("First pause request");
  await reqDialog1.getByRole("button", { name: "Submit Request" }).click();
  await p.getByText("Cancellation Requested", { exact: true }).waitFor();

  await cancelSection.getByRole("button", { name: "Withdraw Request" }).click();
  await cancelSection.getByText("Request Withdrawn", { exact: true }).waitFor();

  await cancelSection.getByRole("button", { name: "Request Cancellation" }).click();
  const reqDialog2 = p.getByRole("dialog");
  await reqDialog2.getByRole("textbox").fill("Confirmed stop mid-service");
  await reqDialog2.getByRole("button", { name: "Submit Request" }).click();
  await p.getByText("Cancellation Requested", { exact: true }).waitFor();

  // 3) Support sees frozen transitions and must halt before confirming cancellation
  await p.setViewportSize({ width: 1280, height: 900 });
  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  await card.getByText("Cancellation Requested", { exact: true }).first().waitFor();
  assert.equal(await statusSelect.locator('option[value="completed"]').isDisabled(), true);
  await card
    .getByText(/Payments, corrections, and reversals are paused while a cancellation request/)
    .waitFor();

  const staffCancel = card.getByRole("region", {
    name: "Cancellation workflow for SP-20261224-A102",
  });
  assert.equal(
    await staffCancel.getByRole("button", { name: /Confirm Cancellation Complete/ }).count(),
    0,
  );
  await staffCancel.getByLabel("Halt reason").fill("Internal halt reason secret");
  await staffCancel.getByLabel("Fulfilled progress record").fill("Internal progress 2 of 5 clears");
  await staffCancel.getByRole("button", { name: "Halt Service" }).click();
  await card.getByText("Service Halted", { exact: true }).first().waitFor();
  assert.equal(await staffCancel.getByRole("button", { name: "Reject Request" }).count(), 0);

  // 4) Customer sees Service Halted across list & detail, cannot withdraw, and sees zero internal halt notes
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders");
  const a102Row = p.locator("a", { hasText: "SP-20261224-A102" });
  await a102Row.getByText("Service Halted", { exact: true }).waitFor();

  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Service Halted", { exact: true }).first().waitFor();
  const progress = p.getByRole("list", { name: "Order progress" });
  assert.equal(await progress.getByText("Service Halted", { exact: true }).count(), 1);
  assert.equal(await cancelSection.getByRole("button", { name: "Withdraw Request" }).count(), 0);
  for (const secret of ["Internal halt reason secret", "Internal progress 2 of 5 clears", "Maya"]) {
    assert.equal(await p.getByText(secret).count(), 0, `Halted detail leaked ${secret}`);
  }

  // 5) Support confirms cancellation complete -> Customer sees Cancelled + Paid $120.00 + refund note with zero leaks
  await p.setViewportSize({ width: 1280, height: 900 });
  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  await staffCancel.getByRole("button", { name: "Confirm Cancellation Complete" }).click();
  const doneDialog = p.getByRole("dialog");
  await doneDialog.getByRole("textbox").fill("Internal confirm cancel secret");
  await doneDialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await card.getByText("Order cancellation confirmed and completed.").waitFor();
  assert.equal(await statusSelect.inputValue(), "cancelled");

  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.reload();
  await p.getByText("Amount paid: $120.00").waitFor();
  assert.equal(await p.getByText(/Remaining balance/).count(), 0);
  await cancelSection
    .getByText(/Cancellation completed\. Any refund for paid amounts is handled separately/)
    .waitFor();
  const paySummary = p.getByRole("region", { name: "Payment summary" });
  await paySummary.getByText("+$120.00").waitFor();

  for (const secret of [
    "Internal halt reason secret",
    "Internal progress 2 of 5 clears",
    "Internal confirm cancel secret",
    "Maya",
  ]) {
    assert.equal(await p.getByText(secret).count(), 0, `Cancelled detail leaked ${secret}`);
  }
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    "No horizontal overflow at 390px after cancellation",
  );
});

test("5D R01-R03/C03 cancelled paid order runs Support refund request, Admin adjust/revoke/re-approve, locked execution, and 390px customer privacy", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Quote A102 ($120), Customer confirms, Support pays $120, starts, requests cancel, halts & confirms cancel
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByRole("textbox", { name: /Team Scrim Strategy Lab/ }).fill("31");
  await card.getByRole("button", { name: "Publish quote" }).click();
  await card.getByText(/Final confirmation required/).waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const paySection = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await paySection.getByRole("button", { name: /Fill remaining/ }).click();
  await paySection.getByRole("button", { name: "Record Payment" }).click();
  await paySection.getByText("Paid: $120.00").waitFor();

  const statusSelect = card.getByLabel("Status for SP-20261224-A102");
  await statusSelect.selectOption("in_progress");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved", { exact: true }).waitFor();

  const staffCancel = card.getByRole("region", {
    name: "Cancellation workflow for SP-20261224-A102",
  });
  await staffCancel.getByRole("button", { name: "Request Cancellation" }).click();
  const cReqDialog = p.getByRole("dialog");
  await cReqDialog.getByRole("textbox").fill("Customer stopped mid-run");
  await cReqDialog.getByRole("button", { name: "Submit request" }).click();
  await staffCancel.getByLabel("Halt reason").fill("Halt for refund test");
  await staffCancel.getByLabel("Fulfilled progress record").fill("Done 1 of 3");
  await staffCancel.getByRole("button", { name: "Halt Service" }).click();
  await staffCancel.getByRole("button", { name: "Confirm Cancellation Complete" }).click();
  const cDoneDialog = p.getByRole("dialog");
  await cDoneDialog.getByRole("textbox").fill("Confirmed cancelled");
  await cDoneDialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await card.getByText("Order cancellation confirmed and completed.").waitFor();

  // 2) Support creates $90 refund request
  const refundSection = card.getByRole("region", { name: "Refunds for SP-20261224-A102" });
  await refundSection.getByLabel("Refund type").selectOption("Partial Cancellation Refund");
  await refundSection.getByLabel("Requested amount (USD)").fill("90");
  await refundSection.getByLabel("Refund reason").fill("Secret support refund reason");
  await refundSection
    .getByLabel("Negotiated agreement (internal basis)")
    .fill("Secret agreement 90");
  await refundSection.getByRole("button", { name: "Submit Refund Request" }).click();
  await refundSection.getByText("Pending Admin Review").first().waitFor();

  // 3) Admin adjusts $90 -> $70 (with reason + reconfirmed), revokes approval, re-approves $70, then executes locked $70
  await role("Admin");
  const adminRefund = card.getByRole("region", { name: "Refunds for SP-20261224-A102" });
  await adminRefund.getByLabel("Approved amount (USD)").fill("70");
  await adminRefund.getByLabel(/Decision note/).fill("Admin adjusted secret 70");
  await adminRefund.getByLabel(/Customer has been re-contacted/).check();
  await adminRefund.getByRole("button", { name: "Approve Adjusted Amount" }).click();
  await adminRefund.getByText("Locked: $70.00 (v1)").waitFor();

  await adminRefund.getByRole("button", { name: "Revoke Approval" }).click();
  const revokeDialog = p.getByRole("dialog");
  await revokeDialog.getByRole("textbox").fill("Need to recheck secret");
  await revokeDialog.getByRole("button", { name: "Revoke Approval" }).click();
  await adminRefund
    .getByText("Approval revoked — request returned to Pending Admin Review.")
    .waitFor();

  await adminRefund.getByLabel("Approved amount (USD)").fill("70");
  await adminRefund.getByLabel(/Decision note/).fill("Confirmed final adjusted 70");
  await adminRefund.getByRole("button", { name: "Approve Adjusted Amount" }).click();
  await adminRefund.getByText("Locked: $70.00 (v3)").waitFor();

  await adminRefund.getByLabel("External reference (optional)").fill("PAYOUT-SECRET-70");
  await adminRefund.getByLabel("Internal note (optional)").fill("Internal payout note");
  await adminRefund.getByRole("button", { name: "Record Refund Execution" }).click();
  await adminRefund.getByText("Refund execution completed for $70.00.").waitFor();
  await adminRefund.getByText("Net paid: $50.00").waitFor();

  // 4) Customer checks /orders & /orders/detail at 390px (with reload): sees Cancelled + Refunded $70 + Net paid $50, zero internal leaks
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders");
  const a102Row = p.locator("a", { hasText: "SP-20261224-A102" });
  await a102Row.getByText("Cancelled", { exact: true }).waitFor();
  await a102Row.getByText("Partially Refunded · $70.00").waitFor();
  await a102Row.getByText("Paid $120.00 · Refunded $70.00").waitFor();

  await p.goto("/orders/detail?id=demo-order-102");
  await p.reload();
  await p.getByText("Partially Refunded · $70.00").waitFor();
  const pubRefund = p.getByRole("region", { name: "Refund status" });
  await pubRefund.getByText("Refund Status · Partially Refunded").waitFor();
  await pubRefund.getByText("Refunded amount: $70.00").waitFor();
  await p.getByText("−$70.00").waitFor();
  await p.getByText("$50.00").first().waitFor();

  for (const secret of [
    "Secret support refund reason",
    "Secret agreement 90",
    "Admin adjusted secret 70",
    "Need to recheck secret",
    "Confirmed final adjusted 70",
    "PAYOUT-SECRET-70",
    "Internal payout note",
    "$90.00",
    "Maya",
    "Alex",
  ]) {
    assert.equal(await p.getByText(secret).count(), 0, `Refund customer view leaked ${secret}`);
  }
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    "No horizontal overflow at 390px with refund status",
  );
});

test("5D R04/A1 completed order after-sales refund handles unknown outcome verification (failed -> retry -> success)", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Quote A102 ($120), confirm, pay $120, start, and mark Completed
  await p.goto("/staff/orders");
  await role("Support");
  await openA102(p);
  const card = p.locator("details", { hasText: "SP-20261224-A102" });
  await card.getByRole("textbox", { name: /Team Scrim Strategy Lab/ }).fill("31");
  await card.getByRole("button", { name: "Publish quote" }).click();
  await card.getByText(/Final confirmation required/).waitFor();

  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByRole("button", { name: "Confirm Final Price" }).click();
  await p.getByText(/Price and services locked/).waitFor();

  await role("Support");
  await p.goto("/staff/orders");
  await openA102(p);
  const paySection = card.getByRole("region", { name: "Simulated payments for SP-20261224-A102" });
  await paySection.getByRole("button", { name: /Fill remaining/ }).click();
  await paySection.getByRole("button", { name: "Record Payment" }).click();
  await paySection.getByText("Paid: $120.00").waitFor();

  const statusSelect = card.getByLabel("Status for SP-20261224-A102");
  await statusSelect.selectOption("in_progress");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved", { exact: true }).waitFor();
  await statusSelect.selectOption("completed");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved", { exact: true }).waitFor();

  // 2) Support creates $40 after-sales refund on Completed order; Admin approves
  const refundSection = card.getByRole("region", { name: "Refunds for SP-20261224-A102" });
  await refundSection.getByLabel("Refund type").selectOption("After-Sales Adjustment");
  await refundSection.getByLabel("Requested amount (USD)").fill("40");
  await refundSection.getByLabel("Refund reason").fill("Post-completion goodwill adjustment");
  await refundSection
    .getByLabel("Negotiated agreement (internal basis)")
    .fill("Customer agreed to $40 after-sales refund");
  await refundSection.getByRole("button", { name: "Submit Refund Request" }).click();
  await refundSection.getByText("Pending Admin Review").first().waitFor();

  await role("Admin");
  const adminRefund = card.getByRole("region", { name: "Refunds for SP-20261224-A102" });
  await adminRefund.getByRole("button", { name: "Approve Refund" }).click();
  await adminRefund.getByText("Locked: $40.00 (v1)").waitFor();

  // 3) Support records Unknown execution -> retry blocked -> verifies Failed -> retries to Success
  await role("Support");
  const supportRefund = card.getByRole("region", { name: "Refunds for SP-20261224-A102" });
  await supportRefund.getByLabel("Simulated outcome").selectOption("unknown");
  await supportRefund.getByRole("button", { name: "Record Refund Execution" }).click();
  await supportRefund.getByText(/Pending Verification · External outcome/).waitFor();
  assert.equal(
    await supportRefund.getByRole("button", { name: /Retry Refund Execution/ }).count(),
    0,
  );

  await supportRefund
    .getByLabel("Verification note (required)")
    .fill("Gateway timed out, no payout settled");
  await supportRefund.getByRole("button", { name: "Confirm Refund Failed" }).click();
  await supportRefund.getByText(/Previous execution failed/).waitFor();

  await supportRefund.getByLabel("Simulated outcome").selectOption("success");
  await supportRefund.getByRole("button", { name: "Retry Refund Execution" }).click();
  await supportRefund.getByText("Refund execution completed for $40.00.").waitFor();

  // 4) Customer sees Completed + Partially Refunded $40 + Net paid $80, hiding internal verification note
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-102");
  await p.getByText("Completed", { exact: true }).first().waitFor();
  await p.getByText("Partially Refunded · $40.00").waitFor();
  await p.getByText("−$40.00").waitFor();
  await p.getByText("$80.00").first().waitFor();
  assert.equal(await p.getByText("Gateway timed out, no payout settled").count(), 0);
});

test("6D homepage tour, DEMO exception scenarios, operations queue draft retention, and audit filters", async (t) => {
  const { p, open, role } = await session(t, 1280, 900);

  // 1) Homepage tour distinguishes staff quote vs customer acceptance and provides Exception Tour
  await p.goto("/#demo-tour");
  const tour = p.locator("#demo-tour");
  await tour.getByText(/Staff quote \(not yet locked\)/).waitFor();
  await tour.getByText(/Confirm Final Price/).waitFor();
  await tour.getByText(/Exception & Operations Tour/).click();
  await tour.getByText("SP-20261226-D204").waitFor();
  await tour.getByText("SP-20261227-E519").waitFor();
  await tour.getByText("SP-20261228-F831").waitFor();

  // 2) Switch to Admin on Staff Orders and click DEMO -> Load Exception Scenarios
  await p.goto("/staff/orders");
  await role("Admin");
  await open();
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForNavigation(),
    p.getByRole("button", { name: "Load Exception Scenarios" }).click(),
  ]);

  // 3) Verify Operations Queue counts and draft preservation across queue switches
  const queueGroup = p.getByRole("group", { name: "Operations queue filters" });
  await queueGroup.getByRole("button", { name: /All orders\s*6/ }).waitFor();
  await queueGroup.getByRole("button", { name: /Quote actions\s*1/ }).waitFor();
  await queueGroup.getByRole("button", { name: /Payment corrections\s*1/ }).waitFor();
  await queueGroup.getByRole("button", { name: /Partial balance due\s*1/ }).waitFor();
  await queueGroup.getByRole("button", { name: /Cancellation actions\s*1/ }).waitFor();
  await queueGroup.getByRole("button", { name: /Refund review\s*1/ }).waitFor();

  // Type unsaved note draft in A102, switch to Refund review (only F831 visible), switch back -> draft preserved
  await openA102(p);
  const a102Card = p.locator("details", { hasText: "SP-20261224-A102" });
  const a102Note = a102Card.getByLabel(/Internal staff note for SP-20261224-A102/);
  await a102Note.fill("Unsaved queue switch draft");

  await queueGroup.getByRole("button", { name: /Refund review/ }).click();
  assert.equal(await a102Card.isVisible(), false);
  const f831Card = p.locator("details", { hasText: "SP-20261228-F831" });
  assert.equal(await f831Card.isVisible(), true);

  await queueGroup.getByRole("button", { name: /All orders/ }).click();
  assert.equal(await a102Note.inputValue(), "Unsaved queue switch draft");

  // Existing Quote task dropdown still filters cleanly
  const quoteTaskSelect = p.getByRole("combobox", { name: "Quote task", exact: true });
  await quoteTaskSelect.selectOption("quote");
  assert.equal(await a102Card.isVisible(), true);
  assert.equal(await f831Card.isVisible(), false);
  await quoteTaskSelect.selectOption("all");

  // 4) Admin All activity audit filter & search
  const allActivity = p.locator("details", { hasText: "All activity" });
  await allActivity.locator("summary").click();
  const auditFilterGroup = allActivity.getByRole("group", { name: "Filter audit events" });
  await auditFilterGroup.getByRole("button", { name: "Refund", exact: true }).click();
  await allActivity.getByText("Refund requested").waitFor();
  await allActivity.getByText("SP-20261228-F831").waitFor();
  await auditFilterGroup.getByRole("button", { name: "All", exact: true }).click();
  await allActivity.getByRole("searchbox", { name: "Filter all activity" }).fill("E519");
  await allActivity.getByText("SP-20261227-E519").first().waitFor();
});

test("6D F831 refund approval and execution renders default-expanded public Order Timeline at 390px with zero leaks", async (t) => {
  const { p, open, role } = await session(t, 1280, 900);

  await p.goto("/staff/orders");
  await role("Admin");
  await open();
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForNavigation(),
    p.getByRole("button", { name: "Load Exception Scenarios" }).click(),
  ]);

  // Expand F831, verify 4-dimension lifecycle overview, adjust $90 -> $70 and execute payout
  const f831Card = p.locator("details", { hasText: "SP-20261228-F831" });
  await p.locator("summary").filter({ hasText: "SP-20261228-F831" }).click();
  const overview = f831Card.locator('[aria-label="Lifecycle overview for SP-20261228-F831"]');
  await overview.getByText("Cancelled").waitFor();
  await overview.getByText("Paid in Full").waitFor();
  await overview.getByText("Pending Admin Review").waitFor();

  const refundRegion = f831Card.getByRole("region", { name: "Refunds for SP-20261228-F831" });
  await refundRegion.getByLabel("Approved amount (USD)").fill("70");
  await refundRegion.getByLabel(/Decision note/).fill("Admin secret adjustment for F831");
  await refundRegion.getByLabel(/Customer has been re-contacted/).check();
  await refundRegion.getByRole("button", { name: "Approve Adjusted Amount" }).click();
  await refundRegion.getByText("Locked: $70.00 (v1)").waitFor();

  await refundRegion.getByLabel("External reference (optional)").fill("F831-SECRET-PAYOUT-REF");
  await refundRegion.getByRole("button", { name: "Record Refund Execution" }).click();
  await refundRegion.getByText("Refund execution completed for $70.00.").waitFor();

  // Switch to Customer at 390px and inspect default-expanded Order Timeline on F831 detail
  await p.setViewportSize({ width: 390, height: 844 });
  await role("Customer");
  await p.goto("/orders/detail?id=demo-order-f831");
  await p.reload();

  const timeline = p.getByRole("region", { name: "Order timeline" });
  await timeline.getByText("Order Timeline").waitFor();
  await timeline.getByText("Refund completed · $70.00").waitFor();
  await timeline.getByText("Refund approved · $70.00").waitFor();
  await timeline.getByText("Cancellation completed").waitFor();
  await timeline.getByText("Service halted").waitFor();

  // Expand full history and verify earlier milestones
  await timeline.getByRole("button", { name: /Show all \d+ updates/ }).click();
  await timeline.getByText("Quote v1 published · $150.00").waitFor();
  await timeline.getByText("Final price confirmed & locked").waitFor();
  await timeline.getByText("Order placed").waitFor();

  for (const secret of [
    "Admin secret adjustment for F831",
    "F831-SECRET-PAYOUT-REF",
    "DEMO-PP-831",
    "Coach confirmed session paused",
    "Crown of Eclipse cleared (1/2 items delivered)",
    "Admin may adjust to $70",
    "$90.00",
    "Maya",
    "Alex",
  ]) {
    assert.equal(await p.getByText(secret).count(), 0, `F831 customer view leaked ${secret}`);
  }
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    "No horizontal overflow at 390px with Order Timeline",
  );

  // Reset Demo Data cleanly restores 3 base orders
  await open();
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForNavigation(),
    p.getByRole("button", { name: "Reset Demo Data" }).click(),
  ]);
  await p.goto("/orders");
  await p.getByText("3 orders placed on this account").waitFor();
});

test("8D UI enforces refund type matrix & positive net-paid cap, blocks cancellation close during pending correction, and lets Admin resolve correction to close", async (t) => {
  const { p, open, role } = await session(t, 1280, 900);

  await p.goto("/staff/orders");
  await role("Admin");
  await open();
  p.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    p.waitForNavigation(),
    p.getByRole("button", { name: "Load Exception Scenarios" }).click(),
  ]);

  // 1) Support inspects uncancelled D204 ($50 paid, pending correction): refund dropdown excludes cancellation/after-sales types and caps at $49.99
  await role("Support");
  await p.locator("summary").filter({ hasText: "SP-20261226-D204" }).click();
  const d204Card = p.locator("details", { hasText: "SP-20261226-D204" });
  const refundRegion = d204Card.getByRole("region", { name: "Refunds for SP-20261226-D204" });

  const uncancelledOptions = await refundRegion
    .getByLabel("Refund type")
    .locator("option")
    .allTextContents();
  assert.deepEqual(uncancelledOptions, ["Item / Scope Reduction", "Other"]);
  await refundRegion.getByRole("button", { name: "Fill max ($49.99)" }).waitFor();

  await refundRegion.getByLabel("Requested amount (USD)").fill("50");
  await refundRegion.getByLabel("Refund reason").fill("Attempt full refund while uncancelled");
  await refundRegion.getByLabel("Negotiated agreement (internal basis)").fill("Should block");
  await refundRegion.getByRole("button", { name: "Submit Refund Request" }).click();
  await refundRegion
    .getByRole("alert")
    .filter({ hasText: /positive net paid balance/i })
    .waitFor();

  // Clear refund draft cleanly before switching workflow steps
  await refundRegion.getByLabel("Requested amount (USD)").fill("");
  await refundRegion.getByLabel("Refund reason").fill("");
  await refundRegion.getByLabel("Negotiated agreement (internal basis)").fill("");

  // 2) Submit cancellation on D204 while correction is pending -> close action blocked until correction is resolved
  const cancelRegion = d204Card.getByRole("region", {
    name: "Cancellation workflow for SP-20261226-D204",
  });
  await cancelRegion.getByRole("button", { name: "Request Cancellation" }).click();
  const reqDialog = p.getByRole("dialog");
  await reqDialog.getByLabel("Reason").fill("Customer requested cancel on D204");
  await reqDialog.getByRole("button", { name: "Submit request" }).click();
  await cancelRegion.getByText(/Pending payment correction requests must be resolved/).waitFor();
  assert.equal(
    await cancelRegion.getByRole("button", { name: "Approve & Complete Cancellation" }).count(),
    0,
  );
  const overview = d204Card.locator('[aria-label="Lifecycle overview for SP-20261226-D204"]');
  await overview.getByText("Requested · Resolve Correction").waitFor();

  // 3) Admin resolves the existing correction during active cancellation -> close button unlocks and completes cancellation
  await role("Admin");
  const adminD204 = p.locator("details", { hasText: "SP-20261226-D204" });
  if (!(await adminD204.evaluate((el) => el.hasAttribute("open")))) {
    await adminD204.locator("summary").first().click();
  }
  const payRegion = adminD204.getByRole("region", {
    name: "Simulated payments for SP-20261226-D204",
  });
  await payRegion.getByRole("button", { name: "Approve & Reverse" }).waitFor();
  await payRegion.getByRole("button", { name: "Reject request" }).click();
  const rejDialog = p.getByRole("dialog");
  await rejDialog.getByLabel("Reason").fill("Bank reference verified valid");
  await rejDialog.getByRole("button", { name: "Reject request" }).click();
  await payRegion.getByText("Correction request rejected.").waitFor();

  const adminCancelRegion = adminD204.getByRole("region", {
    name: "Cancellation workflow for SP-20261226-D204",
  });
  await adminCancelRegion.getByRole("button", { name: "Approve & Complete Cancellation" }).click();
  const closeDialog = p.getByRole("dialog");
  await closeDialog.getByLabel("Reason").fill("Correction cleared; closing cancellation");
  await closeDialog.getByRole("button", { name: "Confirm Cancellation" }).click();
  await adminCancelRegion.getByText("Order cancellation confirmed and completed.").waitFor();

  // 4) Switch back to Support: cancelled D204 now unlocks Cancellation Refund types and full $50.00 cap
  await role("Support");
  const supportD204 = p.locator("details", { hasText: "SP-20261226-D204" });
  if (!(await supportD204.evaluate((el) => el.hasAttribute("open")))) {
    await supportD204.locator("summary").first().click();
  }
  const postCancelRefund = supportD204.getByRole("region", {
    name: "Refunds for SP-20261226-D204",
  });
  const cancelledOptions = await postCancelRefund
    .getByLabel("Refund type")
    .locator("option")
    .allTextContents();
  assert.deepEqual(cancelledOptions, [
    "Full Cancellation Refund",
    "Partial Cancellation Refund",
    "Other",
  ]);
  await postCancelRefund.getByRole("button", { name: "Fill max ($50.00)" }).waitFor();
});

test("8E UI renders Time not recorded without Invalid Date, avoids duplicate completed milestones at 390px, and enforces SQL money ceiling in staff forms", async (t) => {
  const { p, role } = await session(t, 1280, 900);

  // 1) Customer views seeded in_progress B408 at 390px: sees Time not recorded, zero Invalid Date, no overflow
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("/orders/detail?id=demo-order-408");
  const timelineBefore = p.getByRole("region", { name: "Order timeline" });
  await timelineBefore.getByText("Service in progress").waitFor();
  await timelineBefore.getByText("Time not recorded").waitFor();
  assert.equal(await timelineBefore.getByText(/Invalid Date/i).count(), 0);
  const overflowBefore = await p.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  assert.equal(overflowBefore, false, "No horizontal overflow on B408 at 390px");

  // 2) Support edits internal staff_note and marks B408 Completed, plus verifies SQL ceiling in A102 quote editor
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.goto("/staff/orders");
  await role("Support");

  // Check SQL ceiling ($99,999,999.99) & float-drift input in A102 quote panel
  await p.locator("summary").filter({ hasText: "SP-20261224-A102" }).click();
  const a102Card = p.locator("details", { hasText: "SP-20261224-A102" });
  const tbdInput = a102Card.locator("input#price-demo-oi-2");
  await tbdInput.fill("35184372088832.02");
  await a102Card.getByText("Check unit prices").waitFor();
  await a102Card.getByRole("button", { name: "Publish quote" }).click();
  await a102Card.getByText("Invalid unit price.").waitFor();
  await a102Card.getByRole("button", { name: "Discard" }).click();

  // Edit B408 internal note and complete B408
  await p.locator("summary").filter({ hasText: "SP-20261222-B408" }).click();
  const b408Card = p.locator("details", { hasText: "SP-20261222-B408" });
  await b408Card
    .getByLabel("Internal staff note for SP-20261222-B408 (hidden from customers)")
    .fill("8E internal note check");
  await b408Card.locator('select:has(option[value="completed"])').selectOption("completed");
  await b408Card.getByRole("button", { name: "Update Order" }).click();
  await b408Card.getByRole("button", { name: "Saved" }).waitFor();

  // 3) Customer reloads B408 at 390px: single Order completed + Service started (Time not recorded) + Order placed, zero Invalid Date
  await role("Customer");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("/orders/detail?id=demo-order-408");
  const timelineAfter = p.getByRole("region", { name: "Order timeline" });
  await timelineAfter.getByText("Order completed").waitFor();
  await timelineAfter.getByText("Service started").waitFor();
  await timelineAfter.getByText("Time not recorded").waitFor();
  assert.equal(
    await timelineAfter.locator("strong", { hasText: "Order completed" }).count(),
    1,
    "Must render exactly one Order completed milestone",
  );
  assert.equal(await timelineAfter.getByText(/Invalid Date/i).count(), 0);
  assert.equal(await p.getByText("8E internal note check").count(), 0);
  const overflowAfter = await p.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  assert.equal(overflowAfter, false, "No horizontal overflow on completed B408 at 390px");
});

test("9C03 old v4 refunds retain review, revocation and verification actions after reload", async (t) => {
  const { default: db } = await import("./tests/refunds-v4-fddcae8.json", {
    with: { type: "json" },
  });
  const { p } = await session(t, 1280, 900);
  await p.addInitScript((data) => {
    if (!localStorage.getItem("septem_demo_db_v1"))
      localStorage.setItem("septem_demo_db_v1", JSON.stringify(data));
  }, db);
  await p.goto("/staff/orders");
  for (const status of ["review", "approved", "verification"]) {
    const trade = db.trades.find((row) => row.refunds[0]?.status === status);
    const number = db.orders.find((o) => o.id === trade.orderId).order_no;
    await p.locator("summary").filter({ hasText: number }).click();
    const region = p.getByRole("region", { name: `Refunds for ${number}` });
    const button = (name) => region.getByRole("button", { name, exact: true });
    if (status === "verification") {
      await region.getByLabel("Verification note (required)").fill("Confirmed historical refund");
      await button("Confirm Refund Succeeded").click();
      await region
        .getByText(/Net paid:/)
        .filter({ hasText: "$0.00" })
        .waitFor();
      await p.reload();
      assert.equal(
        await p.evaluate(
          (id) =>
            JSON.parse(localStorage.getItem("septem_demo_db_v1")).trades.find(
              (row) => row.orderId === id,
            ).refunds[0].status,
          trade.orderId,
        ),
        "completed",
      );
    } else {
      await region.getByText(/This request no longer matches/).waitFor();
      assert.ok(
        await button(
          status === "review" ? "Approve Refund" : "Record Refund Execution",
        ).isDisabled(),
      );
      assert.ok(
        await button(status === "review" ? "Reject Request" : "Revoke Approval").isEnabled(),
      );
    }
  }
});

test("9C04-05 UI blocks completion and cancellation close during active scope reduction refund while allowing halt, verify, revoke, and reject", async (t) => {
  const { p, role } = await session(t, 1280, 900);
  await p.goto("/checkout");
  await p.fill("#character-name", "N02 Tester");
  await p.fill("#discord-username", "n02.demo");
  await p.getByRole("button", { name: "Place Order" }).click();
  await p.waitForURL(/\/orders\/detail\?id=/);
  const orderNo = await p.evaluate(
    () => JSON.parse(localStorage.getItem("septem_demo_db_v1")).orders[0].order_no,
  );
  assert.ok(orderNo);

  // Support records full payment ($89), starts service, and creates an active $20 Item / Scope Reduction refund
  await role("Support");
  await p.goto("/staff/orders");
  await p.locator("summary").filter({ hasText: orderNo }).click();
  const card = p.locator("details").filter({ hasText: orderNo });
  const payRegion = p.getByRole("region", { name: `Simulated payments for ${orderNo}` });
  await payRegion.getByRole("button", { name: /Fill remaining/ }).click();
  await payRegion.getByRole("button", { name: /Record/i }).click();
  await payRegion.getByText(/Paid in Full/).waitFor();

  await card.getByLabel(`Status for ${orderNo}`).selectOption("in_progress");
  await card.getByRole("button", { name: "Update Order" }).click();
  await card.getByText("Saved").waitFor();

  const refundRegion = p.getByRole("region", { name: `Refunds for ${orderNo}` });
  await refundRegion.getByLabel("Requested amount (USD)").fill("20");
  await refundRegion.getByLabel("Refund reason").fill("Dropped bonus coaching stage");
  await refundRegion
    .getByLabel("Negotiated agreement (internal basis)")
    .fill("Agreed $20 reduction");
  await refundRegion.getByRole("button", { name: "Submit Refund Request" }).click();
  await refundRegion.getByText("Active Refund · Pending Admin Review").waitFor();

  // Admin approves the $20 scope reduction; verify Completed option is disabled and hint is shown
  await role("Admin");
  await p.reload();
  await p.locator("summary").filter({ hasText: orderNo }).click();
  const adminCard = p.locator("details").filter({ hasText: orderNo });
  const adminRefund = p.getByRole("region", { name: `Refunds for ${orderNo}` });
  await adminRefund.getByRole("button", { name: "Approve Refund", exact: true }).click();
  await adminRefund.getByText("Active Refund · Approved · Ready to Execute").waitFor();

  const statusSelect = adminCard.getByLabel(`Status for ${orderNo}`);
  assert.equal(
    await statusSelect.locator('option[value="completed"]').isDisabled(),
    true,
    "Completed status must be disabled while active Item / Scope Reduction refund exists",
  );
  await adminCard.getByText(/In Progress · Resolve Active Refund/).waitFor();
  await adminCard
    .getByText(
      /Complete execution, or revoke and reject, the active Item \/ Scope Reduction refund before completing this order/,
    )
    .waitFor();

  // Request cancellation and halt service (both MUST remain allowed)
  const cancelRegion = p.getByRole("region", { name: `Cancellation workflow for ${orderNo}` });
  await cancelRegion.getByRole("button", { name: "Request Cancellation" }).click();
  const dlg = p.getByRole("dialog");
  await dlg.getByRole("textbox").fill("Customer decided to cancel remaining sessions");
  await dlg.getByRole("button", { name: "Submit request" }).click();
  await cancelRegion.getByRole("heading", { name: /Cancellation Requested/ }).waitFor();

  await cancelRegion.getByLabel("Halt reason").fill("Stopped remaining sessions");
  await cancelRegion.getByLabel("Fulfilled progress record").fill("Completed 1 of 3 sessions");
  await cancelRegion.getByRole("button", { name: "Halt Service" }).click();
  await adminCard.getByText(/Halted · Resolve Active Refund/).waitFor();
  assert.equal(
    await cancelRegion.getByRole("button", { name: "Confirm Cancellation Complete" }).count(),
    0,
    "Confirm Cancellation Complete must be hidden while active scope reduction refund blocks close",
  );
  await cancelRegion.getByText(/before completing cancellation/).waitFor();

  // Record Unknown execution -> enters Pending Verification; verify button stays accessible and close stays blocked
  await adminRefund.getByLabel("Simulated outcome").selectOption("unknown");
  await adminRefund.getByRole("button", { name: "Record Refund Execution" }).click();
  await adminRefund.getByText("Active Refund · Pending Verification").waitFor();
  await cancelRegion
    .getByText(
      /Verify the pending Item \/ Scope Reduction refund execution before completing cancellation/,
    )
    .waitFor();
  assert.equal(
    await cancelRegion.getByRole("button", { name: "Confirm Cancellation Complete" }).count(),
    0,
  );

  // Confirm Failed -> STILL blocked; Revoke Approval -> back to Review, STILL blocked; Reject -> unblocks!
  await adminRefund.getByLabel("Verification note (required)").fill("Gateway confirmed no debit");
  await adminRefund.getByRole("button", { name: "Confirm Refund Failed", exact: true }).click();
  await adminRefund.getByText("Active Refund · Execution Failed · Retryable").waitFor();
  assert.equal(
    await cancelRegion.getByRole("button", { name: "Confirm Cancellation Complete" }).count(),
    0,
  );

  await adminRefund.getByRole("button", { name: "Revoke Approval", exact: true }).click();
  const revokeDlg = p.getByRole("dialog");
  await revokeDlg.getByRole("textbox").fill("Revoking failed scope reduction");
  await revokeDlg.getByRole("button", { name: "Revoke Approval", exact: true }).click();
  await adminRefund.getByText("Active Refund · Pending Admin Review").waitFor();
  assert.equal(
    await cancelRegion.getByRole("button", { name: "Confirm Cancellation Complete" }).count(),
    0,
    "Revoking back to review must keep cancellation close blocked",
  );

  await adminRefund.getByRole("button", { name: "Reject Request", exact: true }).click();
  const rejectDlg = p.getByRole("dialog");
  await rejectDlg.getByRole("textbox").fill("Superseded by formal cancellation");
  await rejectDlg.getByRole("button", { name: "Reject Refund", exact: true }).click();
  await adminCard.getByText(/Halted · Ready to Close/).waitFor();

  await cancelRegion.getByRole("button", { name: "Confirm Cancellation Complete" }).click();
  const closeDlg = p.getByRole("dialog");
  await closeDlg.getByRole("textbox").fill("Confirmed cancellation after refund rejected");
  await closeDlg.getByRole("button", { name: "Confirm Cancellation" }).click();
  await cancelRegion.getByRole("heading", { name: /Cancellation Completed/ }).waitFor();

  await p.reload();
  await p.locator("summary").filter({ hasText: orderNo }).waitFor();
  assert.equal(
    await p.evaluate(
      (no) =>
        JSON.parse(localStorage.getItem("septem_demo_db_v1")).orders.find((o) => o.order_no === no)
          ?.status,
      orderNo,
    ),
    "cancelled",
  );
});

test("9C06-08 checkout enforces authoritative product snapshot, rejects misbound checkoutRequests on reload, and blocks stale tab checkout", async (t) => {
  const { p } = await session(t, 1280, 900);

  // 1) N05: Even if stored cart row carries tampered name & image, placed order uses authoritative catalog metadata
  await p.goto("/checkout");
  await p.locator("#character-name").waitFor();
  await p.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("septem_demo_db_v1"));
    const row = db.carts[db.activeUserId][0];
    row.product_name = "wrong-browser-name";
    row.product_image = "/images/cards/wrong-browser.svg";
    localStorage.setItem("septem_demo_db_v1", JSON.stringify(db));
  });
  await p.reload();
  await p.fill("#character-name", "TrustedSnapHero");
  await p.fill("#discord-username", "snap.demo");
  await p.getByRole("button", { name: "Place Order" }).click();
  await p.waitForURL(/\/orders\/detail\?id=/);
  await p.getByText("Crown of Eclipse (Apex)").first().waitFor();
  const savedOrder = await p.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("septem_demo_db_v1"));
    return db.orders[0];
  });
  assert.equal(savedOrder.order_items[0].product_name, "Crown of Eclipse (Apex)");
  assert.equal(savedOrder.order_items[0].product_image, "/images/cards/card-1.svg");
  assert.equal(JSON.stringify(savedOrder).includes("wrong-browser"), false);

  // 2) N04: Misbinding checkoutRequest A to another order of the same customer enters read-only protection on reload
  const secondPage = await p.context().newPage();
  await secondPage.setViewportSize({ width: 1280, height: 900 });
  await secondPage.goto("/products/1");
  await secondPage.getByRole("button", { name: "Add to Cart" }).click();
  await secondPage.getByText("Added ✓").waitFor();
  await secondPage.goto("/checkout");
  await secondPage.fill("#character-name", "SecondHero");
  await secondPage.fill("#discord-username", "second.demo");
  await secondPage.getByRole("button", { name: "Place Order" }).click();
  await secondPage.waitForURL(/\/orders\/detail\?id=/);

  const tamperedRaw = await secondPage.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("septem_demo_db_v1"));
    const [reqA, reqB] = db.checkoutRequests;
    db.checkoutRequests = [{ ...reqA, orderId: reqB.orderId }];
    const raw = JSON.stringify(db);
    localStorage.setItem("septem_demo_db_v1", raw);
    return raw;
  });
  await secondPage.goto("/orders");
  await secondPage.getByText(/Invalid demo data\. Original preserved\./).waitFor();
  assert.equal(
    await secondPage.evaluate(() => localStorage.getItem("septem_demo_db_v1")),
    tamperedRaw,
    "Misbound checkoutRequest snapshot must be preserved verbatim in read-only mode",
  );

  // 3) N03: Reset from tab B invalidates tab A's stale checkout submission without overwriting tab B's reset state
  const secondDemo = secondPage.getByRole("button", { name: /^DEMO ·/ });
  if ((await secondDemo.getAttribute("aria-expanded")) !== "true") await secondDemo.click();
  secondPage.once("dialog", (dialog) => dialog.accept());
  await Promise.all([
    secondPage.waitForEvent("load"),
    secondPage.getByRole("button", { name: "Reset Demo Data" }).click(),
  ]);
  await secondPage.getByText("SP-20261224-A102").waitFor();

  await p.goto("/checkout");
  await p.fill("#character-name", "StaleTabHero");
  await p.fill("#discord-username", "stale.demo");
  const resetByTabB = await secondPage.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("septem_demo_db_v1"));
    db.orders = db.orders.slice(0, 3);
    db.simulatePriceChange = !db.simulatePriceChange;
    const raw = JSON.stringify(db);
    localStorage.setItem("septem_demo_db_v1", raw);
    return raw;
  });
  await p.getByRole("button", { name: "Place Order" }).click();
  await p
    .locator("form")
    .getByRole("alert")
    .filter({ hasText: /Demo data changed in another tab/ })
    .waitFor();
  assert.equal(
    await p.evaluate(() => localStorage.getItem("septem_demo_db_v1")),
    resetByTabB,
    "Stale checkout must not overwrite the newer snapshot written by another tab",
  );
  await secondPage.close();
});
