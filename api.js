const API_BASE = "https://api.eveses.com";
async function getToken() {
  const { token } = await browser.storage.local.get("token");
  return token || "";
}
async function setToken(token) {
  await browser.storage.local.set({ token: token || "" });
}
function newIntentKey() {
  return crypto.randomUUID();
}
const REQUEST_TIMEOUT_MS = 2e4;
function list(value, what) {
  if (Array.isArray(value)) return value;
  if (value === void 0 || value === null) return [];
  const err = new Error("eveses sent back a " + what + " list we couldn't read. Try again shortly.");
  err.shape = what;
  throw err;
}
async function request(method, path, { body, idempotencyKey, noAuth } = {}) {
  const init = { method, headers: { Accept: "application/json" } };
  if (!noAuth) {
    const token = await getToken();
    if (!token) {
      const err = new Error("You're signed out. Connect again to keep using this.");
      err.status = 401;
      throw err;
    }
    init.headers.Authorization = "Bearer " + token;
  }
  if (body !== void 0) {
    init.headers["Content-Type"] = "application/json";
    if (idempotencyKey) init.headers["Idempotency-Key"] = idempotencyKey;
    init.body = JSON.stringify(body);
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  init.signal = abort.signal;
  let res;
  try {
    res = await fetch(API_BASE + path, init);
  } catch (e) {
    if (abort.signal.aborted) {
      const err2 = new Error("eveses didn't answer in time \u2014 try again.");
      err2.timeout = true;
      throw err2;
    }
    const err = new Error("Can't reach eveses right now \u2014 check your connection.");
    err.network = true;
    throw err;
  }
  if (res.status === 401) {
    const err = new Error("Your eveses sign-in has expired \u2014 open the eveses add-on and press Connect.");
    err.status = 401;
    throw err;
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch (e) {
    if (abort.signal.aborted) {
      const err = new Error("eveses didn't finish answering in time \u2014 try again.");
      err.timeout = true;
      throw err;
    }
    payload = null;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const err = new Error(String(messageFor(res, payload)));
    err.status = res.status;
    err.payload = payload;
    err.retryAfter = res.headers.get("Retry-After");
    throw err;
  }
  if (payload === null && res.status !== 204) {
    throw new Error("We couldn't read the answer from eveses. Check your orders before trying again.");
  }
  return payload;
}
const ERROR_COPY = {
  not_delivered: "That order hasn't been delivered yet.",
  not_awaiting_code: "That order isn't waiting for a code.",
  provider_unavailable: "We couldn't reach that service just now \u2014 try again shortly.",
  extend_unsupported: "This number can't be extended.",
  quote_unavailable: "That option isn't available right now.",
  purchase_failed: "The purchase didn't go through.",
  insufficient_balance: "Your balance is too low for this \u2014 top up and try again.",
  no_availability: "Nothing is available at that price right now.",
  cancel_too_early: "This number can't be cancelled for another minute or two \u2014 try again shortly.",
  cancel_window_closed: "The window for cancelling this one has closed.",
  sms_already_arrived: "A code has already arrived, so the order stands.",
  already_finished: "That order is already closed.",
  expired: "That has expired \u2014 start again.",
  invalid_code: "That code is not valid any more.",
  extension_disabled: "That isn't enabled on your account."
};
function messageFor(res, payload) {
  if (res.status === 429) {
    const after = res.headers.get("Retry-After");
    return after ? `Too many requests \u2014 try again in ${after}s.` : "Too many requests \u2014 try again shortly.";
  }
  if (payload && payload.errors && typeof payload.errors === "object") {
    const first = Object.values(payload.errors)[0];
    if (Array.isArray(first) && first[0]) return String(first[0]);
    if (typeof first === "string" && first) return first;
  }
  if (payload && payload.message) return deframework(String(payload.message));
  if (payload && payload.error) {
    return ERROR_COPY[payload.error] || "That didn't work \u2014 try again, or contact us if it keeps happening.";
  }
  return "Something went wrong (" + res.status + ").";
}
const FRAMEWORK_NOISE = [
  [/^this action is unauthorized\.?$/i, "That isn't available on your account \u2014 check your plan, or contact us if that looks wrong."],
  [/^unauthenticated\.?$/i, "Your session has ended \u2014 reconnect the add-on."],
  [/^server error\.?$/i, "Something broke on our side \u2014 try again shortly, and contact us if it keeps happening."],
  [/^too many requests\.?$/i, "Too many requests \u2014 try again shortly."],
  [/^not found\.?$/i, "We couldn't find that \u2014 close this window, open it again and retry."],
  [/^forbidden\.?$/i, "That isn't available on your account \u2014 check your plan, or contact us if that looks wrong."]
];
function deframework(text) {
  for (const [pattern, copy] of FRAMEWORK_NOISE) {
    if (pattern.test(text.trim())) return copy;
  }
  return text;
}
const apiGet = (path) => request("GET", path);
const apiPost = (path, body, idempotencyKey) => request("POST", path, { body: body === void 0 ? {} : body, idempotencyKey });
async function me() {
  return apiGet("/api/v1/me");
}
async function wallet() {
  return apiGet("/api/v1/wallet");
}
async function numbersSummary(mode = "activation") {
  const j = await apiGet(`/api/v1/numbers/summary?mode=${encodeURIComponent(mode)}`);
  return {
    countries: list(j.countries, "country"),
    loyaltyDiscountBps: Number(j.loyalty_discount_bps || 0)
  };
}
async function numbersPricing(country, mode = "activation") {
  const j = await apiGet(
    `/api/v1/numbers/pricing?mode=${encodeURIComponent(mode)}&country=${encodeURIComponent(country)}`
  );
  return { currency: j.currency || "USD", services: list(j.services, "service") };
}
async function buyNumber({ country, service, mode = "activation", durationMinutes, maxPriceCents, idempotencyKey }) {
  const body = { mode, country, service };
  if (durationMinutes) body.duration_minutes = durationMinutes;
  if (maxPriceCents) body.max_price_cents = maxPriceCents;
  return apiPost("/api/v1/numbers/orders", body, idempotencyKey);
}
async function numberOrders() {
  const j = await apiGet("/api/v1/numbers/orders?per_page=50");
  return Array.isArray(j) ? j : list(j.data || j.orders, "order");
}
async function numberSms(uuid) {
  return apiGet(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/sms`);
}
async function cancelNumber(uuid) {
  return apiPost(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/cancel`);
}
async function finishNumber(uuid) {
  return apiPost(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/finish`);
}
async function numberExtendOptions(uuid) {
  return apiGet(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/extension-options`);
}
async function extendNumber(uuid, durationMinutes) {
  return apiPost(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/extend`, { duration_minutes: durationMinutes });
}
async function anotherCode(uuid, confirmPriceCents) {
  const body = confirmPriceCents === void 0 || confirmPriceCents === null ? {} : { confirm_price_cents: confirmPriceCents };
  return apiPost(`/api/v1/numbers/orders/${encodeURIComponent(uuid)}/retry`, body);
}
async function proxyExtendOptions(uuid) {
  const j = await apiGet(`/api/v1/proxy/orders/${encodeURIComponent(uuid)}/extend-options`);
  return list(j.options, "extend option");
}
async function extendProxy(uuid, days) {
  return apiPost(`/api/v1/proxy/orders/${encodeURIComponent(uuid)}/extend`, { days });
}
async function proxyOrders() {
  return apiGet("/api/v1/proxy/orders");
}
async function proxyPricing() {
  const j = await apiGet("/api/v1/proxy/pricing");
  return {
    currency: j.currency || "USD",
    residential: list(j.residential, "traffic plan"),
    // Display must be a subset of buyable: a per-IP product with no plans or
    // no in-stock location cannot be ordered, and the catalogue currently
    // publishes four such families.
    static: list(j.static, "product").filter(
      (p) => list(p.plans, "plan").length > 0 && list(p.locations, "location").some((l) => !l.out_of_stock)
    )
  };
}
async function proxyLocations(type = "residential") {
  const j = await apiGet(`/api/v1/proxy/locations?type=${encodeURIComponent(type)}`);
  if (j.geo && Array.isArray(j.geo.countries)) return j.geo.countries;
  if (Array.isArray(j.products)) {
    const out = [];
    for (const p of j.products) {
      for (const l of list(p.locations, "location")) {
        if (!l.out_of_stock) out.push({ code: String(l.id), name: l.name });
      }
    }
    return out;
  }
  if (Array.isArray(j.locations)) return j.locations;
  if (j === null || j === void 0) return [];
  if (typeof j === "object" && Object.keys(j).length === 0) return [];
  const err = new Error("eveses sent back an exit-country list we couldn't read. Try again shortly.");
  err.shape = "exit country";
  throw err;
}
async function cabinetConnectPageExists() {
  try {
    const res = await fetch(CABINET_URL + "/account/connect", { method: "GET", redirect: "follow" });
    return res.status !== 404;
  } catch (e) {
    return true;
  }
}
async function proxyQuote(params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== void 0 && v !== null && v !== "") qs.set(k, String(v));
  }
  return apiGet(`/api/v1/proxy/quote?${qs.toString()}`);
}
async function buyProxy(body, idempotencyKey) {
  return apiPost("/api/v1/proxy/orders", body, idempotencyKey);
}
async function captchaRates() {
  const j = await apiGet("/api/v1/captcha/rates");
  return j.rates || {};
}
async function captchaSolve(type, params, idempotencyKey) {
  return apiPost("/api/v1/captcha/solve", { type, params }, idempotencyKey);
}
async function captchaResult(taskId) {
  return apiGet(`/api/v1/captcha/result/${encodeURIComponent(taskId)}`);
}
async function listAccounts() {
  const j = await apiGet("/api/v1/accounts");
  return list(j.accounts, "account");
}
async function accountShow(uuid) {
  return apiGet(`/api/v1/accounts/${encodeURIComponent(uuid)}`);
}
async function accountRequestCode(uuid, idempotencyKey) {
  return apiPost(`/api/v1/accounts/${encodeURIComponent(uuid)}/request-code`, {}, idempotencyKey);
}
async function accountSession(uuid) {
  return apiGet(`/api/v1/accounts/${encodeURIComponent(uuid)}/session`);
}
async function emailPricing() {
  const j = await apiGet("/api/v1/emails/pricing");
  return { currency: j.currency || "USD", domains: list(j.domains, "domain") };
}
async function emailOrders() {
  const j = await apiGet("/api/v1/emails/orders");
  return Array.isArray(j) ? j : list(j.emails || j.orders, "inbox");
}
async function buyEmail(domain, idempotencyKey) {
  return apiPost("/api/v1/emails/orders", { domain }, idempotencyKey);
}
async function emailMessages(uuid) {
  const j = await apiGet(`/api/v1/emails/${encodeURIComponent(uuid)}/messages?per_page=100`);
  return list(j.messages, "message");
}
async function emailMarkRead(uuid, messageId) {
  return apiPost(
    `/api/v1/emails/${encodeURIComponent(uuid)}/messages/${encodeURIComponent(messageId)}/read`
  );
}
async function marketplaceOrders() {
  const j = await apiGet("/api/v1/marketplace/orders");
  return { orders: list(j.orders, "marketplace order"), total: Number(j.total || 0) };
}
async function marketplaceMatches(search) {
  const q = new URLSearchParams({ category: "accounts", search: String(search || "") });
  const j = await apiGet("/api/v1/marketplace/catalog?" + q.toString());
  const rows = list(j.items ?? j.products ?? j.data ?? j, "marketplace product");
  return rows.filter((r) => Number(r.stock ?? r.quantity ?? 0) > 0).map((r) => ({
    name: String(r.name || "Account"),
    price_cents: Number(r.price_cents ?? r.user_price_cents ?? r.provider_price_cents ?? 0),
    stock: Number(r.stock ?? r.quantity ?? 0),
    currency: String(r.currency || j.currency || "USD")
  })).filter((r) => r.price_cents > 0).sort((a, b) => a.price_cents - b.price_cents);
}
async function marketplaceReveal(uuid) {
  return apiPost(`/api/v1/marketplace/orders/${encodeURIComponent(uuid)}/reveal`);
}
async function pairStart() {
  return request("POST", "/api/public/connect/start", { body: {}, noAuth: true });
}
async function pairClaim(code, claimSecret) {
  return request("POST", "/api/public/connect/claim", {
    body: { code, claim_secret: claimSecret },
    noAuth: true
  });
}
const CABINET_URL = "https://eveses.com";
export {
  API_BASE,
  CABINET_URL,
  pairStart,
  pairClaim,
  cabinetConnectPageExists,
  emailPricing,
  emailOrders,
  buyEmail,
  emailMessages,
  emailMarkRead,
  getToken,
  setToken,
  newIntentKey,
  me,
  wallet,
  numbersSummary,
  numbersPricing,
  buyNumber,
  numberOrders,
  numberSms,
  cancelNumber,
  finishNumber,
  numberExtendOptions,
  extendNumber,
  anotherCode,
  proxyOrders,
  proxyExtendOptions,
  extendProxy,
  proxyPricing,
  proxyLocations,
  proxyQuote,
  buyProxy,
  captchaRates,
  captchaSolve,
  captchaResult,
  listAccounts,
  accountShow,
  accountRequestCode,
  accountSession,
  marketplaceOrders,
  marketplaceMatches,
  marketplaceReveal
};
