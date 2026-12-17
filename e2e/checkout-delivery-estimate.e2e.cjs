// Browser test for the checkout delivery estimate. All API calls are mocked;
// nothing reaches production. Run: npm run build && npx vite preview --port 4173
// then (with Playwright installed): node e2e/checkout-delivery-estimate.e2e.cjs
const { chromium } = require("playwright");
const BASE = "http://localhost:4173";
const OVERLAY = "div.fixed.inset-0.backdrop-blur-sm.z-50";
const results = [];
const ok = (name, cond, extra = "") => { results.push([cond ? "PASS" : "FAIL", name, extra]); };

async function setup(browser, estimateHandler) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const state = { estimateCalls: [], overlaySeen: false, aborted: 0 };
  page.on("requestfailed", (r) => { if (r.url().includes("delivery-estimate")) state.aborted++; });
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE)) return route.continue();
    if (url.includes("/shipping/delivery-estimate")) {
      state.estimateCalls.push(JSON.parse(route.request().postData() || "{}").destination);
      return estimateHandler(route, state);
    }
    if (url.includes("/shipping/validate-address")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, valid: true }) });
    }
    if (url.includes("api.ataloptical.org")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: [] }) });
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem("cartItems", JSON.stringify([{ id: "p1", _id: "p1", name: "Test Frame", price: 120, quantity: 1, image: "", cat_id: "" }]));
    localStorage.setItem("checkoutDraft", JSON.stringify({ email: "a@b.co", phone: "416 123 4567", shippingName: "Test User", shippingStreet: "1 King St", shippingCity: "Toronto", shippingProvince: "Ontario" }));
  });
  await page.goto(BASE + "/checkout");
  await page.waitForSelector("text=Next", { timeout: 15000 });
  await page.waitForTimeout(800);
  await page.click("text=Next");
  await page.waitForSelector('input[placeholder="Postal Code"]');
  // watch for the full-screen overlay while the estimate runs
  state.poll = setInterval(async () => { try { if (await page.locator(OVERLAY).count()) state.overlaySeen = true; } catch {} }, 100);
  return { ctx, page, state };
}
const json = (status, body, delay = 0) => async (route) => { await new Promise(r => setTimeout(r, delay)); try { await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }); } catch {} };
const done = async (s) => { clearInterval(s.state.poll); await s.ctx.close(); };

(async () => {
  const browser = await chromium.launch();

  // 1. success (slow-ish network: 1.5s)
  let s = await setup(browser, json(200, { success: true, estimatedDelivery: "Dec. 21, 2026", estimatedDeliveryMax: "Dec. 22, 2026", province: "ON" }, 1500));
  await s.page.fill('input[placeholder="Postal Code"]', "M5V 2T6");
  await s.page.waitForSelector("text=Calculating delivery date", { timeout: 3000 });
  ok("success: inline spinner shown while pending", true);
  await s.page.waitForSelector("text=Estimated delivery: Dec. 21, 2026 – Dec. 22, 2026", { timeout: 5000 });
  ok("success: estimate shown", true);
  ok("success: no full-screen overlay during estimate", !s.state.overlaySeen);
  ok("success: exactly one request", s.state.estimateCalls.length === 1, JSON.stringify(s.state.estimateCalls));
  await done(s);

  // 2. invalid postal codes
  s = await setup(browser, json(400, { success: false, code: "INVALID_POSTAL_CODE", message: "Invalid postal code" }));
  await s.page.fill('input[placeholder="Postal Code"]', "12345");
  await s.page.waitForTimeout(1000);
  ok("invalid format: no request sent", s.state.estimateCalls.length === 0);
  ok("invalid format: inline validation message", await s.page.locator("text=Invalid postal code. Example: A1A 1A1").count() === 1);
  await s.page.fill('input[placeholder="Postal Code"]', "D1A 1A1");
  await s.page.waitForSelector("text=Estimated delivery is temporarily unavailable.", { timeout: 4000 });
  ok("server-rejected postal: friendly message, loader cleared", await s.page.locator("text=Calculating delivery date").count() === 0);
  await done(s);

  // 3. Loomis timeout: backend never answers -> client 9s timeout
  s = await setup(browser, async () => {});
  await s.page.fill('input[placeholder="Postal Code"]', "T2P 1J9");
  const t0 = Date.now();
  await s.page.waitForSelector("text=Calculating delivery date", { timeout: 3000 });
  // customer keeps typing / continues while pending
  await s.page.fill('input[placeholder="Street"]', "2 King St W");
  await s.page.waitForSelector("text=Estimated delivery is temporarily unavailable.", { timeout: 15000 });
  const took = Date.now() - t0;
  ok("timeout: friendly message after ~9s", took > 8000 && took < 12000, `${took}ms`);
  ok("timeout: loader cleared", await s.page.locator("text=Calculating delivery date").count() === 0);
  ok("timeout: no full-screen overlay", !s.state.overlaySeen);
  await s.page.click("text=Next");
  await s.page.waitForTimeout(500);
  ok("timeout: customer can continue to Billing step", await s.page.locator('span.text-\\[\\#f00000\\].font-bold:has-text("Billing")').count() === 1);
  await done(s);

  // 4. provider unavailable (503 from backend)
  s = await setup(browser, json(503, { success: false, code: "SHIPPING_PROVIDER_UNAVAILABLE", message: "Estimated delivery is temporarily unavailable" }, 200));
  await s.page.fill('input[placeholder="Postal Code"]', "V6B 1A1");
  await s.page.waitForSelector("text=Estimated delivery is temporarily unavailable.", { timeout: 4000 });
  ok("503: friendly message", true);
  await s.page.click("text=Next");
  await s.page.waitForTimeout(500);
  ok("503: customer can continue", await s.page.locator('span.text-\\[\\#f00000\\].font-bold:has-text("Billing")').count() === 1);
  await done(s);

  // 5. rapid postal changes: debounced, only last postal requested; stale reply ignored
  s = await setup(browser, async (route, st) => {
    const dest = JSON.parse(route.request().postData()).destination;
    await new Promise(r => setTimeout(r, dest === "M5V2T6" ? 2500 : 300));
    try { await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, estimatedDelivery: dest === "M5V2T6" ? "OLD" : "Dec. 23, 2026", estimatedDeliveryMax: "x" }) }); } catch {}
  });
  const inp = s.page.locator('input[placeholder="Postal Code"]');
  await inp.pressSequentially("M5V 2T6", { delay: 60 });
  await inp.fill(""); await inp.pressSequentially("K1A 0B1", { delay: 60 });
  await inp.fill(""); await inp.pressSequentially("H2X 1Y4", { delay: 60 });
  await s.page.waitForTimeout(1500);
  ok("rapid typing: debounced to one request", s.state.estimateCalls.length === 1, JSON.stringify(s.state.estimateCalls));
  // stale-response race: request A (slow) then change to B quickly after A fired
  s.state.estimateCalls.length = 0;
  await inp.fill("M5V 2T6");
  await s.page.waitForTimeout(900); // A fires
  await inp.fill("H2X 1Y4");       // cached from before -> no request; A must be cancelled
  await s.page.waitForTimeout(3000);
  const shown = await s.page.locator("text=Estimated delivery:").innerText();
  ok("rapid typing: stale response never overwrites newer postal", shown.includes("Dec. 23, 2026") && !shown.includes("OLD"), shown);
  ok("rapid typing: repeat postal served from cache", !s.state.estimateCalls.includes("H2X1Y4"), JSON.stringify(s.state.estimateCalls));
  await done(s);

  // 6. navigation away while pending
  s = await setup(browser, async () => {});
  const errs = [];
  s.page.on("pageerror", (e) => errs.push(e.message));
  await s.page.fill('input[placeholder="Postal Code"]', "M5V 2T6");
  await s.page.waitForSelector("text=Calculating delivery date", { timeout: 3000 });
  await s.page.evaluate(() => { window.history.pushState({}, "", "/cart"); window.dispatchEvent(new PopStateEvent("popstate")); });
  await s.page.waitForTimeout(1500);
  ok("navigation: pending request cancelled", s.state.aborted >= 1, `aborted=${s.state.aborted}`);
  ok("navigation: no page errors / no overlay", errs.length === 0 && (await s.page.locator(OVERLAY).count()) === 0, errs.join("|"));
  await done(s);

  await browser.close();
  for (const r of results) console.log(r.join("  "));
  process.exit(results.some(r => r[0] === "FAIL") ? 1 : 0);
})().catch((e) => { console.error(e); for (const r of results) console.log(r.join("  ")); process.exit(1); });
