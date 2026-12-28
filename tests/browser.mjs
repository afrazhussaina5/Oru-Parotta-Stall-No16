// Test the production bundle with an isolated in-memory stall.
import { preview } from "vite";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { memory } from "../server/store.ts";
import { seedDemo } from "../server/demo.ts";
import { api } from "../server/http.ts";
import { payuTransport } from "../server/payu.ts";
import { razorpayTransport } from "../server/razorpay.ts";
const db = memory();
await seedDemo(db);
await db.tx(async (t) =>
  t.put("users/demo", {
    id: "demo",
    email: "demo@localhost",
    role: "admin",
    active: true,
  }),
);
let endpoint = api(db);
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 5187, strictPort: true },
  plugins: [
    {
      name: "test-stall",
      configurePreviewServer(s) {
        s.middlewares.use((req, res, next) =>
          req.url.startsWith("/api/") ? void endpoint(req, res) : next(),
        );
      },
    },
  ],
});
const initialFetch = globalThis.fetch;
const origCreateLink = payuTransport.createLink;
const origGetLink = payuTransport.getLink;
const origCheckLinkPage = payuTransport.checkLinkPage;
let browser;
const errors = [];
async function setup(path, width = 1300, beforeGoto) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  p.setDefaultTimeout(20000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", async (d) => d.accept());
  if (beforeGoto) await beforeGoto(p);
  await p.goto("http://127.0.0.1:5187" + path);
  return p;
}
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).last().click();
const input = (p, name, value) =>
  p
    .locator('input[name="' + name + '"]')
    .last()
    .fill(value);
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const outage = await browser.newPage();
  await outage.route("**/api/stall", (route) =>
    route.fulfill({
      status: 500,
      contentType: "text/plain",
      body: "A server error has occurred",
    }),
  );
  await outage.goto("http://127.0.0.1:5187/");
  await outage
    .getByText(
      "The stall service is temporarily unavailable. Please try again.",
    )
    .waitFor();
  await outage.unroute("**/api/stall");
  await click(outage, "Try again");
  await outage.locator(".card").first().waitFor();
  await outage.close();
  const unconfigured = await browser.newPage();
  await unconfigured.route("**/api/stall", (route) => {
    assert.equal(route.request().postDataJSON().action, "staffSession");
    return route.fulfill({ json: { mode: "unavailable" } });
  });
  await unconfigured.goto("http://127.0.0.1:5187/admin");
  await unconfigured.getByText("Staff sign-in needs setup").waitFor();
  assert.equal(await unconfigured.getByText("Sign out").count(), 0);
  await unconfigured.close();
  const isolated = { ...memory(), demo: false, ownerLogin: true };
  await seedDemo(isolated);
  const cfg = await isolated.get("settings/store");
  await isolated.tx(async (t) =>
    t.put("settings/store", { ...cfg, open: false, online: false }),
  );
  process.env.PAYU_CLIENT_ID = "client_test_mock";
  process.env.PAYU_CLIENT_SECRET = randomUUID();
  process.env.PAYU_MERCHANT_ID = "merchant_test_mock";
  process.env.RAZORPAY_KEY_ID = "rzp_test_mock";
  process.env.RAZORPAY_KEY_SECRET = "razorpay_browser_mock_secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = "razorpay_browser_webhook_secret";
  let mockLinks = new Map();
  let mockPaid = false;
  payuTransport.createLink = async (args) => {
    mockLinks.set(args.invoiceNumber, {
      successURL: args.successURL,
      failureURL: args.failureURL,
      subAmount: args.subAmount,
    });
    return {
      invoiceNumber: args.invoiceNumber,
      paymentLink: `https://mock.payu.test/pay/${encodeURIComponent(args.invoiceNumber)}`,
      totalAmount: args.subAmount,
      status: "active",
    };
  };
  payuTransport.checkLinkPage = async () => true;
  payuTransport.getLink = async (invoiceNumber) => {
    const info = mockLinks.get(invoiceNumber);
    return {
      invoiceNumber,
      paymentLink: `https://mock.payu.test/pay/${encodeURIComponent(invoiceNumber)}`,
      currency: "INR",
      totalAmount: info?.subAmount ?? 69,
      totalAmountCollected: mockPaid ? (info?.subAmount ?? 69) : 0,
      status: mockPaid ? "paid" : "active",
      transactions: mockPaid
        ? [
            {
              mihpayid: "mih_" + invoiceNumber,
              status: "success",
              amount: info?.subAmount ?? 69,
            },
          ]
        : [],
    };
  };
  let razorpayPaid = true;
  let razorpaySequence = 0;
  const razorpayAmounts = new Map();
  razorpayTransport.createOrder = async (amount) => {
    const id = `order_browser_${++razorpaySequence}`;
    razorpayAmounts.set(id, amount);
    return { id, amount, currency: "INR" };
  };
  razorpayTransport.getPayment = async (id) => {
    const order_id = id.replace(/^pay_/, "");
    return {
      id,
      order_id,
      amount: razorpayAmounts.get(order_id) ?? 0,
      currency: "INR",
      status: razorpayPaid ? "captured" : "authorized",
    };
  };
  razorpayTransport.getOrderPayments = async (id) => [
    {
      id: `pay_${id}`,
      order_id: id,
      amount: razorpayAmounts.get(id) ?? 0,
      currency: "INR",
      status: razorpayPaid ? "captured" : "authorized",
    },
  ];
  const routeRazorpayPage = async (p) => {
    await p.route("https://checkout.razorpay.com/v1/checkout.js", (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: `window.Razorpay=function(options){this.open=function(){(async()=>{const paymentId="pay_"+options.order_id;const cryptoKey=await crypto.subtle.importKey("raw",new TextEncoder().encode("razorpay_browser_mock_secret"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const signature=await crypto.subtle.sign("HMAC",cryptoKey,new TextEncoder().encode(options.order_id+"|"+paymentId));const hex=Array.from(new Uint8Array(signature),x=>x.toString(16).padStart(2,"0")).join("");options.handler({razorpay_order_id:options.order_id,razorpay_payment_id:paymentId,razorpay_signature:hex});})();};};`,
      }),
    );
  };
  const routePaymentPages = async (p) => {
    await routePayuPage(p);
    await routeRazorpayPage(p);
  };
  const routePayuPage = async (p) => {
    await p.route("https://mock.payu.test/pay/*", (route) => {
      const invoice = decodeURIComponent(
        route.request().url().split("/pay/")[1] || "",
      );
      const info = mockLinks.get(invoice);
      return route.fulfill({
        contentType: "text/html",
        body: `<html><body>
          <h1>PayU Mock Checkout</h1>
          <a id="payu-success" href="${info.successURL}">Complete payment</a>
          <a id="payu-fail" href="${info.failureURL}">Cancel payment</a>
        </body></html>`,
      });
    });
  };
  const setupCode = randomUUID(),
    testPassword = randomUUID();
  const testEmail = "owner@example.test";
  process.env.LP_ADMIN_SETUP = JSON.stringify({
    email: testEmail,
    digest: createHash("sha256").update(setupCode).digest("hex"),
    expires: Date.now() + 60000,
  });
  endpoint = api(isolated);
  const owner = await setup("/admin", 390);
  await owner.getByText("Set up admin login").waitFor();
  await input(owner, "email", testEmail);
  await input(owner, "code", setupCode);
  await input(owner, "password", testPassword);
  await input(owner, "confirm", testPassword);
  await click(owner, "Create password and sign in");
  await owner.getByRole("heading", { name: "Overview" }).waitFor();
  await owner.reload();
  await owner.getByRole("heading", { name: "Overview" }).waitFor();
  await click(owner, "Sign out");
  await owner.getByText("Admin sign in").waitFor();
  await input(owner, "email", testEmail);
  await input(owner, "password", testPassword);
  await click(owner, "Sign in");
  await owner.getByRole("heading", { name: "Overview" }).waitFor();
  await owner.setViewportSize({ width: 1300, height: 900 });
  const nextPassword = testPassword + "-updated";
  await click(owner, "Staff");
  await input(owner, "currentPassword", testPassword);
  await input(owner, "newPassword", nextPassword);
  await input(owner, "confirmPassword", nextPassword);
  await click(owner, "Update password");
  await owner.getByText("Password updated").waitFor();
  await click(owner, "Sign out");
  await owner.getByText("Admin sign in").waitFor();
  await input(owner, "email", testEmail);
  await input(owner, "password", nextPassword);
  await click(owner, "Sign in");
  await owner.getByRole("heading", { name: "Overview" }).waitFor();
  await click(owner, "Payments");
  await click(owner, "Enable PayU");
  await owner.getByText("PayU · Enabled").waitFor();
  await click(owner, "Enable Razorpay");
  await owner.getByText("Razorpay · Enabled").waitFor();
  await click(owner, "Offline orders");
  await owner
    .getByText("Offline orders · Open · Online orders · Paused")
    .waitFor();
  await click(owner, "Add Bun Parotta · Veg Curry");
  await click(owner, "Place order · ₹69");
  const cashDialog = owner.getByRole("dialog", { name: "Place order" });
  await cashDialog.getByRole("button", { name: "Cash", exact: true }).waitFor();
  await cashDialog.getByRole("button", { name: "UPI", exact: true }).waitFor();
  await click(owner, "Confirm cash received");
  await owner.locator(".receipt").waitFor();
  const cashConfirmed = owner.locator(".receipt .counter-confirmed");
  await cashConfirmed.getByText("Cash Paid – Order Confirmed", { exact: true }).waitFor();
  assert.equal(await cashConfirmed.locator(".steps, .row").count(), 0);
  await owner.locator(".receipt").getByText("LP0001").waitFor();
  await click(owner, "Close");
  await owner.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await owner.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await owner.setViewportSize({ width: 1300, height: 900 });
  await click(owner, "Overview");
  await owner.getByRole("switch", { name: "Online orders" }).click();
  await owner.getByText("Online orders", { exact: true }).waitFor();
  assert.equal((await isolated.get("settings/store")).open, true);
  const customer = await setup("/", 390, routePaymentPages);
  try {
    await click(customer, "Add Bun Parotta · Veg Curry");
    await customer.locator(".cart-toggle").click();
    await click(customer, "Checkout");
    await customer.locator("dialog .choices button").first().waitFor();
    assert.deepEqual(
      await customer.locator("dialog .choices button").allTextContents(),
      ["PayU", "Razorpay", "Cash at stall"],
    );
    await click(customer, "Cash at stall");
    await customer.getByText("Place order · ₹69", { exact: true }).waitFor();
    await click(customer, "PayU");
    await input(customer, "name", "Online Buyer");
    await input(customer, "mobile", "9000000000");
    mockPaid = true;
    await click(customer, "Pay with PayU · ₹69");
    await customer.locator("#payu-success").click();
    await customer.locator(".receipt").getByText("LP0002").waitFor();
    assert.equal((await isolated.list("order_ids")).length, 2);
    await click(customer, "Close");
    await click(customer, "Add Bun Parotta · Veg Curry");
    await customer.locator(".cart-toggle").click();
    await click(customer, "Checkout");
    await input(customer, "name", "Razorpay Buyer");
    await input(customer, "mobile", "9000000000");
    await click(customer, "Razorpay");
    await click(customer, "Pay with Razorpay · ₹69");
    await customer.locator(".receipt").getByText("LP0003").waitFor();
    assert.equal((await isolated.list("order_ids")).length, 3);
  } finally {
    mockPaid = false;
    await customer.close();
  }
  console.log(
    "Offline cash/UPI and online PayU/Razorpay/cash checkout, mobile layout and sequential receipts passed",
  );
  await owner.close();
  delete process.env.LP_ADMIN_SETUP;
  const dbCfg = await db.get("settings/store");
  await db.tx(async (t) => t.put("settings/store", { ...dbCfg, online: true }));
  endpoint = api(db);
  console.log("Owner setup, sign-in, session persistence and sign-out passed");
  const store = await setup("/", 390, routePayuPage);
  const admin = await setup("/admin");
  const kitchen = await setup("/admin");
  await click(kitchen, "Live orders");
  await store.locator(".card").first().waitFor();
  const checkStall = async (section) => {
    assert.equal(
      await section.locator(".stall-name > :first-child").innerText(),
      "Oru Parotta",
    );
    assert.equal(
      await section.locator('.stall-name > span[lang="te"]').innerText(),
      "# పరోటా అంటే ఇదే రా",
    );
  };
  assert.equal(
    await store.locator(".topbar .brand").innerText(),
    "LIVE PAROTTA",
  );
  await checkStall(store.locator(".hero"));
  const heroTitle = store.locator(".hero .stall-name h1");
  const heroBoxA = await heroTitle.boundingBox();
  const heroFont = await heroTitle.evaluate((el) =>
    parseFloat(getComputedStyle(el).fontSize),
  );
  assert(heroFont >= 40, `Expected big Oru Parotta title, got ${heroFont}px`);
  await store.waitForTimeout(350);
  const heroBoxB = await heroTitle.boundingBox();
  assert(
    heroBoxA &&
      heroBoxB &&
      (Math.abs(heroBoxA.x - heroBoxB.x) > 0.2 ||
        Math.abs(heroBoxA.y - heroBoxB.y) > 0.2),
    "Expected Oru Parotta title to be moving",
  );
  assert.equal(
    await store.locator(".hero .roman-tagline").innerText(),
    "Parotta anta idhee ra",
  );
  await store.setViewportSize({ width: 360, height: 800 });
  await click(store, "Stall Info");
  await checkStall(store.getByRole("dialog", { name: "Stall Info" }));
  assert.equal(
    await store.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
  );
  await store
    .getByRole("dialog", { name: "Stall Info" })
    .getByText("Kerala Specials")
    .waitFor();
  await store
    .getByRole("dialog", { name: "Stall Info" })
    .getByText("STALL NO. 16")
    .waitFor();
  await store.getByRole("heading", { name: "Scan for Menu" }).waitFor();
  await store.getByRole("link", { name: "View Menu" }).waitFor();
  for (const phone of ["8500282097", "6300192136", "9515319643"])
    await store
      .getByRole("dialog", { name: "Stall Info" })
      .getByRole("link", { name: new RegExp(phone) })
      .waitFor();
  await click(store, "Close");
  await store.setViewportSize({ width: 390, height: 900 });
  await store
    .locator(".top-banner .hero-tag")
    .getByText("Kerala Specials")
    .waitFor();
  await store
    .locator("footer")
    .getByText(/Kerala Specials · Oru Parotta · Stall No\. 16/)
    .waitFor();
  for (const phone of ["8500282097", "6300192136", "9515319643"])
    await store.locator("footer").getByRole("link", { name: phone }).waitFor();
  assert.equal(
    await store.getByRole("button", { name: /Gold Ticket|Lucky Dip/i }).count(),
    0,
  );
  assert.doesNotMatch(
    await store.locator("#menu").innerText(),
    /Drinks|Filter Coffee|Fresh Lime Soda|Classic Parotta|Combos|\d+ available/i,
  );
  await store
    .locator(".top-banner .hero-tag")
    .getByText("Explore different types of Parotta")
    .waitFor();
  const bannerBox = await store.locator(".top-banner").boundingBox();
  const topbarBox = await store.locator(".topbar").boundingBox();
  assert(
    bannerBox && topbarBox && bannerBox.y + bannerBox.height <= topbarBox.y + 1,
  );
  assert.deepEqual(await store.locator(".card h3").allTextContents(), [
    "Bun Parotta",
    "Killi Parotta",
    "Kuthu Parotta",
    "Nool Parotta",
    "Gopi Parotta",
    "Formal Parotta",
    "Masala Roasted Kaju",
  ]);
  assert.deepEqual(
    await store.locator(".curry-choice .price").allTextContents(),
    [
      "₹69",
      "₹79",
      "₹199",
      "₹199",
      "₹149",
      "₹149",
      "₹129",
      "₹129",
      "₹89",
      "₹89",
    ],
  );
  assert.deepEqual(
    await store.locator(".card-body > .row .price").allTextContents(),
    ["₹89", "₹99"],
  );
  const vegSwitch = store.getByRole("switch", { name: "Veg only" });
  await vegSwitch.click();
  assert.equal(await store.locator(".curry-choice").count(), 5);
  assert.equal(
    await store.getByText("Non-Veg Curry", { exact: true }).count(),
    0,
  );
  await vegSwitch.click();
  const search = store.getByRole("searchbox");
  await search.fill("non veg");
  assert.equal(await store.locator(".curry-choice").count(), 5);
  assert.equal(await store.getByText("Veg Curry", { exact: true }).count(), 0);
  await search.fill("veg curry");
  assert.equal(await store.locator(".curry-choice").count(), 5);
  assert.equal(
    await store.getByText("Non-Veg Curry", { exact: true }).count(),
    0,
  );
  await search.clear();
  await click(store, "Add Killi Parotta · Veg Curry");
  await click(store, "Add Killi Parotta · Non-Veg Curry");
  await store.locator(".cart-toggle").click();
  assert.equal(await store.locator("dialog strong span").innerText(), "₹398");
  await click(store, "Remove one Killi Parotta · Veg Curry");
  await click(store, "Remove one Killi Parotta · Non-Veg Curry");
  await click(store, "Close");
  await click(store, "Save Bun Parotta");
  await click(store, "Saved");
  assert.equal(await store.locator(".card").count(), 1);
  await click(store, "Unsave Bun Parotta");
  await click(store, "All Items");
  await click(store, "Add Bun Parotta · Veg Curry");
  await store.locator(".cart-toggle").click();
  await click(store, "Checkout");
  await store.locator("dialog .choices button").first().waitFor();
  assert.deepEqual(
    await store.locator("dialog .choices button").allTextContents(),
    ["PayU", "Cash at stall"],
  );
  await input(store, "name", "Demo Customer");
  await input(store, "mobile", "9000000000");
  mockPaid = false;
  await store.locator("dialog .primary").click();
  await store.locator("#payu-fail").click();
  await store.getByText("Pay ₹69 with PayU").waitFor();
  await store
    .getByText("Payment was not completed on PayU. Retry payment below.")
    .waitFor();
  await checkStall(store.locator(".receipt"));
  assert.equal(await store.locator(".receipt h3").count(), 0);
  assert.equal(await store.locator(".receipt .soft").count(), 0);
  assert.equal(await store.locator(".receipt .qr").count(), 0);
  await click(store, "Pay ₹69 with PayU");
  await store.locator("#payu-success").waitFor();
  mockPaid = true;
  await store.locator("#payu-success").click();
  await store.getByText("Order ID", { exact: true }).waitFor();
  const id = await store.locator(".receipt h3").innerText();
  const code = (await store.locator(".receipt .qr b").innerText()).slice(-8);
  const collectionQR = await store.locator(".receipt .qr").screenshot();
  assert.equal(id, "LP0001");
  const ticket = kitchen.locator("article").filter({ hasText: id });
  await ticket.getByText("Start preparation").click();
  await ticket.getByText("Mark ready").click();
  await ticket.getByText("Complete order").click();
  await kitchen.locator("dialog input[type=file]").setInputFiles({
    name: "collection.png",
    mimeType: "image/png",
    buffer: collectionQR,
  });
  await kitchen.waitForFunction(
    (expected) =>
      document.querySelector("dialog input[inputmode]")?.value === expected,
    code,
  );
  await click(kitchen, "Verify & complete");
  await store.getByText("Completed", { exact: true }).waitFor();
  assert.equal(await store.locator(".receipt .qr").count(), 0);
  await click(store, "Track another order");
  await store.getByRole("button", { name: id }).waitFor();
  await input(store, "id", "#lp - 1");
  await input(store, "mobile", "9000000001");
  await click(store, "Track order");
  await store.getByText(/Check your order ID/).waitFor();
  assert.equal(await store.locator(".receipt").count(), 0);
  await input(store, "mobile", "9000000000");
  await click(store, "Track order");
  await store.getByText("Completed", { exact: true }).waitFor();
  assert.equal(await store.locator(".receipt h3").innerText(), id);
  await click(store, "Close");
  console.log("Online PayU checkout, kitchen and collection passed");
  // Counter UPI requires a UTR and explicit confirmation before the atomic save.
  endpoint = api(isolated);
  const counter = await setup("/admin");
  await input(counter, "email", testEmail);
  await input(counter, "password", nextPassword);
  await click(counter, "Sign in");
  await counter.getByRole("heading", { name: "Overview" }).waitFor();
  await click(counter, "Offline orders");
  const previousOrders = await isolated.list("orders");
  await click(counter, "Add Bun Parotta · Non-Veg Curry");
  await click(counter, "Place order · ₹79");
  const paymentDialog = counter.getByRole("dialog", { name: "Place order" });
  await paymentDialog.getByRole("button", { name: "Cash", exact: true }).waitFor();
  await paymentDialog.getByRole("button", { name: "UPI", exact: true }).waitFor();
  await paymentDialog.getByRole("button", { name: "Close" }).click();
  assert.equal((await isolated.list("orders")).length, previousOrders.length);
  await click(counter, "Place order · ₹79");
  await click(counter, "UPI");
  await paymentDialog.locator('svg[role="img"]').waitFor();
  assert.equal(await paymentDialog.locator('input[placeholder*="UTR"]').count(), 0);
  let failCounterWrite = true;
  await counter.route("**/api/stall", async (route) => {
    const action = route.request().postDataJSON()?.action;
    if (action === "counterOrder" && failCounterWrite) {
      failCounterWrite = false;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Database write failed." }),
      });
    }
    return route.continue();
  });
  await click(counter, "Confirm Payment");
  await paymentDialog.getByText("Database write failed.").waitFor();
  assert.equal((await isolated.list("orders")).length, previousOrders.length);
  await counter.unroute("**/api/stall");
  await click(counter, "Confirm Payment");
  const upiConfirmed = counter.locator(".receipt .counter-confirmed");
  await upiConfirmed.getByText("UPI Payment – Order Confirmed", { exact: true }).waitFor();
  assert.equal(await upiConfirmed.locator(".steps, .row").count(), 0);
  assert.equal((await isolated.list("orders")).length, previousOrders.length + 1);
  const upiSale = (await isolated.list("orders")).find(
    (order) => order.method === "upi" && order.payment === "Paid",
  );
  assert.equal(upiSale?.payment, "Paid");
  await click(counter, "Close");
  await click(counter, "Revenue");
  await counter.getByText("UPI", { exact: true }).waitFor();
  await counter.close();
  endpoint = api(db);
  console.log("Offline Cash and UPI confirmation, database failure, idempotency and revenue sync passed");
  await click(admin, "Live orders");
  await admin.getByRole("tablist", { name: "Live order views" }).waitFor();
  await click(admin, "Food items");
  await click(admin, "+ Add item");
  await input(admin, "name", "Demo Special");
  await input(admin, "price", "19.50");
  await input(admin, "stock", "8");
  await admin
    .locator("dialog input[type=file]")
    .setInputFiles("public/food/coffee.webp");
  await admin.locator("dialog img.thumb").waitFor();
  await click(admin, "Save item");
  const row = admin
    .locator(".record")
    .filter({ hasText: "Demo Special" })
    .last();
  await row.locator("img").waitFor();
  assert(
    (await row.locator("img").getAttribute("src")).startsWith(
      "/api/stall?photo=",
    ),
  );
  await row.getByText("Edit").click();
  await input(admin, "price", "25");
  await click(admin, "Save item");
  await row.getByText(/₹25/).waitFor();
  await row.getByText("Mark sold out").click();
  await row.getByText(/0 available/).waitFor();
  await row.getByText("Remove").click();
  await row.waitFor({ state: "detached" });
  await click(admin, "Share management");
  for (const [name, amount] of [
    ["Partner A", "300"],
    ["Partner B", "100"],
  ]) {
    await click(admin, "Add partner");
    await input(admin, "name", name);
    await input(admin, "amount", amount);
    await click(admin, "Save partner");
    await admin.locator(".partner-row").filter({ hasText: name }).waitFor();
  }
  const partnerA = admin
    .locator(".partner-row")
    .filter({ hasText: "Partner A" });
  await partnerA.getByText("75.00% share").waitFor();
  await partnerA.getByRole("button", { name: "Edit", exact: true }).click();
  await input(admin, "name", "Partner Alpha");
  await click(admin, "Save partner");
  await admin
    .locator(".partner-row")
    .filter({ hasText: "Partner Alpha" })
    .waitFor();
  await admin
    .locator(".partner-row")
    .filter({ hasText: "Partner Alpha" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await input(admin, "name", "Partner A");
  await click(admin, "Save partner");
  await partnerA.getByText("75.00% share").waitFor();
  await click(admin, "Expenses");
  await input(admin, "category", "Packaging Tape");
  await admin
    .locator('select[name="partnerId"]')
    .selectOption({ label: "Partner A" });
  await input(admin, "amount", "2.50");
  await input(admin, "note", "Test packaging");
  await click(admin, "Record expense");
  await admin.getByText("Packaging Tape").last().waitFor();
  await admin.getByText("Test packaging").last().waitFor();
  await admin.getByText("Paid by Partner A").waitFor();
  await click(admin, "Share management");
  await partnerA.getByText("Record reimbursement").click();
  await input(admin, "amount", "2.50");
  await click(admin, "Save entry");
  await admin.getByText("Expense reimbursement recorded").waitFor();
  await partnerA.getByText("Record payout").click();
  await input(admin, "amount", "10");
  await click(admin, "Save entry");
  await admin.getByText("Profit payout recorded").waitFor();
  await admin
    .locator("footer")
    .getByText(/Kerala Specials · Oru Parotta · Stall No\. 16/)
    .waitFor();
  await admin.setViewportSize({ width: 375, height: 800 });
  assert.equal(
    await admin.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
    false,
  );
  await admin.setViewportSize({ width: 1300, height: 900 });
  console.log(
    "Mobile share management, investment ratios, partner expenses, reimbursement and payout passed",
  );
  await click(admin, "Reports");
  await admin.getByRole("heading", { name: "Reports" }).waitFor();
  await admin.locator(".metrics").waitFor();
  await click(admin, "Website settings");
  await admin.locator(".qr").waitFor();
  await checkStall(admin.locator(".qr"));
  await admin
    .locator("footer")
    .getByText(/Kerala Specials · Oru Parotta · Stall No\. 16/)
    .waitFor();
  await admin.setViewportSize({ width: 375, height: 800 });
  assert.equal(
    await admin.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Menu photos, stock, prices, expenses, net profit and mobile settings passed",
  );
} finally {
  payuTransport.createLink = origCreateLink;
  payuTransport.getLink = origGetLink;
  payuTransport.checkLinkPage = origCheckLinkPage;
  globalThis.fetch = initialFetch;
  delete process.env.PAYU_CLIENT_SECRET;
  delete process.env.PAYU_CLIENT_ID;
  delete process.env.PAYU_MERCHANT_ID;
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  await browser?.close();
  await server.close();
}
