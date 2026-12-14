import {
  CABINET_URL,
  pairStart,
  pairClaim,
  cabinetConnectPageExists,
  setToken,
  accountSession,
  captchaSolve,
  captchaResult,
  captchaRates,
  emailPricing,
  buyEmail,
  emailMessages,
  proxyOrders,
  newIntentKey,
  marketplaceMatches
} from "./api.js";
import { intentKey, spendIntent } from "./intents.js";
const BINDINGS_KEY = "proxyBindings";
const MANAGED_KEY = "managedStores";
const CAPTCHA_KEY = "captchaTask";
const CAPTCHA_ALARM = "eveses-captcha-poll";
let bindings = null;
let managed = null;
let loading = null;
const DEAD_END = { type: "http", host: "127.0.0.1", port: 1 };
const SERVICE_URLS = {
  telegram: "https://web.telegram.org/a/"
};
async function noteProxyFault(message) {
  try {
    await browser.storage.local.set({ proxyFault: { message, at: Date.now() } });
  } catch (e) {
  }
}
async function readProxyFault() {
  try {
    const s = await browser.storage.local.get("proxyFault");
    const f = s.proxyFault;
    if (f && Date.now() - Number(f.at || 0) < 6e5) return f.message;
  } catch (e) {
  }
  return null;
}
const NEVER_PROXIED = ["eveses.com", "localhost", "127.0.0.1"];
function isOurs(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return NEVER_PROXIED.some((h) => host === h || host.endsWith("." + h));
  } catch (e) {
    return false;
  }
}
browser.proxy.onRequest.addListener(
  async (details) => {
    try {
      if (isOurs(details.url)) return { type: "direct" };
      const store = details.cookieStoreId;
      const binding = await bindingFor(store);
      if (binding) {
        return { type: "http", host: binding.host, port: binding.port };
      }
      if (await isManaged(store)) return DEAD_END;
      return { type: "direct" };
    } catch (e) {
      console.error("eveses Connect: proxy resolve failed", e);
      noteProxyFault("Couldn't work out which proxy to use, so traffic was blocked rather than sent out unprotected.");
      return DEAD_END;
    }
  },
  { urls: ["<all_urls>"] }
);
const authAttempts = /* @__PURE__ */ new Map();
try {
  browser.webRequest.onAuthRequired.addListener(
    async (details) => {
      if (!details.isProxy) return {};
      try {
        const binding = await bindingFor(details.cookieStoreId);
        if (!binding) {
          return await isManaged(details.cookieStoreId) ? { cancel: true } : {};
        }
        const tries = (authAttempts.get(details.requestId) || 0) + 1;
        authAttempts.set(details.requestId, tries);
        if (tries > 1) {
          authAttempts.delete(details.requestId);
          console.error("eveses Connect: the proxy rejected our credentials");
          noteProxyFault("The proxy refused our credentials. Re-open the Proxy panel to refresh them, or top up if your traffic has run out.");
          return { cancel: true };
        }
        const asking = details.challenger && details.challenger.host;
        if (asking && asking !== binding.host) {
          console.error("eveses Connect: an unexpected proxy asked for credentials", asking);
          noteProxyFault("Another proxy asked for your credentials and was refused. Check for a system or add-on proxy set on this browser.");
          return { cancel: true };
        }
        return {
          authCredentials: { username: binding.username, password: binding.password }
        };
      } catch (e) {
        return { cancel: true };
      }
    },
    { urls: ["<all_urls>"] },
    ["blocking"]
  );
} catch (e) {
  console.error(
    "eveses Connect: proxy authentication unavailable on this Firefox \u2014 proxied containers will not connect.",
    e
  );
  noteProxyFault("This browser won't let the add-on answer the proxy's login, so routed traffic cannot connect.");
}
browser.webRequest.onCompleted.addListener(
  (d) => authAttempts.delete(d.requestId),
  { urls: ["<all_urls>"] }
);
browser.webRequest.onErrorOccurred.addListener(
  (d) => authAttempts.delete(d.requestId),
  { urls: ["<all_urls>"] }
);
browser.tabs.onUpdated.addListener(
  async (tabId, info, tab) => {
    if (info.status !== "complete" || !tab.url) return;
    if (originOf(tab.url) !== "https://web.telegram.org") return;
    if (!await isManaged(tab.cookieStoreId)) return;
    const key = "session:" + tab.cookieStoreId;
    const stored = await browser.storage.local.get(key);
    const session = stored[key];
    if (!session || !session.payload) return;
    await browser.storage.local.remove(key);
    try {
      await browser.scripting.executeScript({
        target: { tabId },
        func: (payload) => {
          try {
            const entries = JSON.parse(payload);
            for (const [k, v] of Object.entries(entries)) {
              window.localStorage.setItem(k, v);
            }
            window.location.reload();
          } catch (e) {
            console.error("eveses Connect: session inject failed", e);
          }
        },
        args: [session.payload]
      });
    } catch (e) {
      console.error("eveses Connect: injection error", e);
    }
  },
  { properties: ["status"] }
);
browser.contextualIdentities.onRemoved.addListener(async (changeInfo) => {
  const id = changeInfo.contextualIdentity.cookieStoreId;
  await mutate((b, m) => {
    delete b[id];
    delete m[id];
  });
  await browser.storage.local.remove("session:" + id);
});
browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== CAPTCHA_ALARM) return;
  await pollCaptcha();
});
browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || !msg.type) {
    return Promise.resolve({ ok: false, error: "No message type." });
  }
  if (sender.id !== browser.runtime.id) {
    return Promise.resolve({ ok: false, error: "Only the add-on's own popup may ask for this." });
  }
  if (sender.tab) {
    const allowed = [
      "inpage-solve",
      "inpage-state",
      "inpage-price",
      "inpage-domains",
      "inpage-buy-email",
      "inpage-mail",
      "inpage-accounts"
    ];
    if (!allowed.includes(msg.type)) {
      return Promise.resolve({ ok: false, error: "Only the add-on's own popup may ask for this." });
    }
    return handle(() => inPage(msg, sender));
  }
  switch (msg.type) {
    case "open-account":
      return handle(() => openAccount(msg.uuid));
    case "open-proxy-container":
      return handle(() => openProxyContainer(msg.country));
    case "start-captcha":
      return handle(() => startCaptcha(msg.tabId, msg.detection));
    case "captcha-state":
      return handle(() => readCaptchaState());
    case "captcha-adopt":
      return handle(() => adoptCaptchaResult(msg.token, msg.note));
    case "webrtc-get":
      return handle(() => webrtcState());
    case "webrtc-set":
      return handle(() => setWebrtc(msg.on));
    case "pair":
      return handle(() => pair());
    case "master-proxy-get":
      return handle(() => masterState());
    case "master-proxy-set":
      return handle(() => setMaster(msg.on, msg.country));
    default:
      return Promise.resolve({ ok: false, error: "Unknown request: " + msg.type });
  }
});
async function assertCanProxy() {
  const ok = await browser.permissions.contains({ origins: ["<all_urls>"] });
  if (!ok) {
    throw new Error(
      "This add-on no longer has permission to route traffic, so a container cannot be protected. Re-enable its site access in about:addons."
    );
  }
}
function handle(fn) {
  return fn().catch((e) => ({
    ok: false,
    error: String(e && e.message || e),
    status: e && e.status || null
  }));
}
async function pair() {
  if (!await cabinetConnectPageExists()) {
    return {
      ok: false,
      error: `The approval page isn't live yet \u2014 use "Paste an API key instead" for now.`
    };
  }
  const start = await pairStart();
  const code = start.code;
  await browser.storage.local.set({ pairCode: code });
  await browser.tabs.create({
    url: CABINET_URL + "/account/connect?code=" + encodeURIComponent(code),
    active: true
  });
  const deadline = Date.now() + (Number(start.expires_in) || 600) * 1e3;
  while (Date.now() < deadline) {
    await pause(2e3);
    let res;
    try {
      res = await pairClaim(code, start.claim_secret);
    } catch (e) {
      if (e.status === 410 || e.status === 403) {
        return { ok: false, error: e.message };
      }
      continue;
    }
    if (res.status === "approved" && res.key) {
      await setToken(res.key);
      await browser.storage.local.remove("pairCode");
      return { ok: true };
    }
  }
  await browser.storage.local.remove("pairCode");
  return { ok: false, error: "That code expired. Press Connect again." };
}
function pause(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
const DEFAULT_STORE = "firefox-default";
async function verifyRouting() {
  try {
    const res = await fetch("https://ipv4.icanhazip.com", { cache: "no-store" });
    if (!res.ok) {
      return { error: "The proxy answered " + res.status + " \u2014 routing is not working." };
    }
    return { ip: (await res.text()).trim() };
  } catch (e) {
    const msg = String(e && e.message || e);
    return {
      error: /407|auth/i.test(msg) ? "The proxy refused our credentials. Reopen the Proxy panel to refresh them." : "Couldn't reach anything through the proxy \u2014 " + msg.slice(0, 80)
    };
  }
}
async function masterState() {
  const b = await bindingFor(DEFAULT_STORE);
  const s = await browser.storage.local.get("masterCountry");
  return {
    ok: true,
    on: !!b,
    country: s.masterCountry || null,
    fault: b ? await readProxyFault() : null
  };
}
async function setMaster(on, countryIso) {
  if (!on) {
    await mutate((b, m) => {
      delete b[DEFAULT_STORE];
      delete m[DEFAULT_STORE];
    });
    return { ok: true, on: false };
  }
  await assertCanProxy();
  const data = await proxyOrders();
  const res = data && data.residential;
  if (!res || !res.username) {
    return { ok: false, needs_proxy: true, error: "No residential proxy on this account yet." };
  }
  const iso = String(countryIso || "").trim().toLowerCase();
  const ports = res.ports || {};
  await mutate((b, m) => {
    b[DEFAULT_STORE] = {
      host: res.host,
      port: Number(ports.http) || 12321,
      // The session token goes on the PASSWORD. Appended to the username the
      // proxy answers 407, so choosing an exit country broke routing outright
      // — verified against the live network on real sub-users.
      username: res.username,
      password: iso ? res.password + "_country-" + iso : res.password
    };
    m[DEFAULT_STORE] = "master";
  });
  await browser.storage.local.set({ masterCountry: iso || null });
  await browser.storage.local.remove("proxyFault");
  const exit = await verifyRouting();
  if (exit.error) {
    await noteProxyFault(exit.error);
    return { ok: true, on: true, country: iso || null, fault: exit.error };
  }
  return { ok: true, on: true, country: iso || null, exit_ip: exit.ip };
}
const WEBRTC_SAFE = "disable_non_proxied_udp";
async function webrtcState() {
  try {
    const v = await browser.privacy.network.webRTCIPHandlingPolicy.get({});
    return { ok: true, available: true, on: v.value === WEBRTC_SAFE, levelOfControl: v.levelOfControl };
  } catch (e) {
    return { ok: true, available: false, on: false };
  }
}
async function setWebrtc(on) {
  try {
    await browser.privacy.network.webRTCIPHandlingPolicy.set({
      value: on ? WEBRTC_SAFE : "default"
    });
    const now = await browser.privacy.network.webRTCIPHandlingPolicy.get({});
    return { ok: true, on: now.value === WEBRTC_SAFE, levelOfControl: now.levelOfControl };
  } catch (e) {
    return { ok: false, error: "Couldn't change that setting \u2014 another add-on may control it." };
  }
}
async function load() {
  if (bindings && managed) return;
  loading ??= (async () => {
    const stored = await browser.storage.local.get([BINDINGS_KEY, MANAGED_KEY]);
    bindings = stored[BINDINGS_KEY] || {};
    managed = stored[MANAGED_KEY] || {};
  })();
  try {
    await loading;
  } finally {
    loading = null;
  }
}
async function mutate(fn) {
  await load();
  fn(bindings, managed);
  await browser.storage.local.set({ [BINDINGS_KEY]: bindings, [MANAGED_KEY]: managed });
}
async function bindingFor(cookieStoreId) {
  await load();
  return bindings[cookieStoreId] || null;
}
async function isManaged(cookieStoreId) {
  await load();
  return Object.prototype.hasOwnProperty.call(managed, cookieStoreId);
}
async function ensureContainer(key, name, color, icon) {
  await load();
  const remembered = Object.entries(managed).find(([, v]) => v === key);
  if (remembered) {
    try {
      const identity = await browser.contextualIdentities.get(remembered[0]);
      if (identity) return identity;
    } catch (e) {
      await mutate((b, m) => {
        delete b[remembered[0]];
        delete m[remembered[0]];
      });
    }
  }
  return browser.contextualIdentities.create({ name, color, icon });
}
async function openAccount(uuid) {
  await assertCanProxy();
  const data = await accountSession(uuid);
  if (!data.proxy) {
    return {
      ok: false,
      needs_proxy: true,
      error: "This account needs a residential proxy in its own country before it can be opened safely."
    };
  }
  const service = String(data.account.service || "").toLowerCase();
  const url = SERVICE_URLS[service];
  if (!url) {
    return {
      ok: false,
      error: 'We don\u2019t know where to open a "' + data.account.service + '" account yet \u2014 use the credentials in your cabinet.'
    };
  }
  const container = await ensureContainer("account:" + uuid, "eveses:" + uuid.slice(0, 8), "blue", "circle");
  const storeId = container.cookieStoreId;
  await mutate((b, m) => {
    b[storeId] = {
      host: data.proxy.host,
      port: data.proxy.port,
      username: data.proxy.username,
      password: data.proxy.password
    };
    m[storeId] = "account:" + uuid;
  });
  const seeded = !!(data.account.session && data.account.session.payload);
  if (seeded) {
    await browser.storage.local.set({ ["session:" + storeId]: data.account.session });
  }
  await browser.tabs.create({ url, cookieStoreId: storeId });
  return {
    ok: true,
    country: data.account.country_code,
    login_method: data.account.login_method,
    login_code: data.account.login_code || null,
    password: data.account.password || null,
    seeded
  };
}
async function openProxyContainer(countryIso) {
  await assertCanProxy();
  const data = await proxyOrders();
  const res = data && data.residential;
  if (!res || !res.username) {
    return { ok: false, needs_proxy: true, error: "No residential proxy on this account yet." };
  }
  const iso = String(countryIso || "").trim().toLowerCase();
  const key = "browse:" + (iso || "any");
  const label = "eveses:proxy-" + (iso || "any");
  const container = await ensureContainer(key, label, "green", "fence");
  const storeId = container.cookieStoreId;
  const ports = res.ports || {};
  await mutate((b, m) => {
    b[storeId] = {
      host: res.host,
      port: Number(ports.http) || 12321,
      // Country pinning rides in the PASSWORD token, same as the account flow.
      username: res.username,
      password: iso ? res.password + "_country-" + iso : res.password
    };
    m[storeId] = key;
  });
  await browser.tabs.create({ url: "https://api.ipify.org/?format=json", cookieStoreId: storeId });
  return { ok: true, country: iso || null, container: label };
}
let captchaStarting = false;
async function startCaptcha(tabId, detection) {
  const existing = await settleOverdue(await readCaptchaTask());
  if (existing && existing.status === "solving") {
    return { ok: true, already: true, task: existing };
  }
  if (captchaStarting) {
    return { ok: false, error: "A solve is already being bought \u2014 give it a moment." };
  }
  captchaStarting = true;
  try {
    const params = {
      websiteURL: detection.pageurl,
      websiteKey: detection.sitekey,
      // Several validators bind the token to the user agent that solved it.
      userAgent: navigator.userAgent
    };
    if (detection.invisible) params.isInvisible = true;
    const task = await captchaSolve(detection.type, params, newIntentKey());
    const state = {
      task_id: task.task_id,
      kind: detection.kind,
      label: detection.label,
      origin: originOf(detection.pageurl),
      tabId,
      status: "solving",
      price_micro_usd: task.price_micro_usd || null,
      deadline: Date.now() + 18e4,
      token: null,
      note: null
    };
    await saveCaptchaTask(state);
    const delay = Math.max(5, Number(task.retry_after) || 5);
    browser.alarms.create(CAPTCHA_ALARM, { when: Date.now() + delay * 1e3 });
    return { ok: true, task: state };
  } finally {
    captchaStarting = false;
  }
}
async function pollCaptcha() {
  const t = await readCaptchaTask();
  if (!t || t.status !== "solving") return;
  if (Date.now() > t.deadline) {
    await saveCaptchaTask({
      ...t,
      status: "timeout",
      endedAt: Date.now(),
      note: "The solve took too long. It may still finish \u2014 check Captcha usage in your cabinet."
    });
    return;
  }
  let r;
  try {
    r = await captchaResult(t.task_id);
  } catch (e) {
    browser.alarms.create(CAPTCHA_ALARM, { when: Date.now() + 1e4 });
    return;
  }
  if (r.status === "failed" || r.status === "error" || r.error) {
    await saveCaptchaTask({ ...t, status: "failed", endedAt: Date.now(), note: String(r.error || "The solve failed.") });
    return;
  }
  const token = tokenFrom(r.solution);
  if (!token) {
    browser.alarms.create(CAPTCHA_ALARM, { when: Date.now() + 5e3 });
    return;
  }
  await saveCaptchaTask({ ...t, status: "solved", endedAt: Date.now(), token });
  const injected = await injectToken(t, token);
  const current = await readCaptchaTask();
  await saveCaptchaTask({
    ...current,
    status: injected.ok ? "filled" : "solved",
    endedAt: Date.now(),
    callback: !!injected.callback,
    note: injected.ok ? null : injected.error
  });
}
async function injectToken(t, token) {
  try {
    const tab = await browser.tabs.get(t.tabId);
    if (originOf(tab.url) !== t.origin) {
      return { ok: false, error: "That page has changed \u2014 copy the token and paste it yourself." };
    }
  } catch (e) {
    return { ok: false, error: "That tab is gone \u2014 copy the token and paste it yourself." };
  }
  try {
    await browser.scripting.executeScript({ target: { tabId: t.tabId }, files: ["/captcha.js"] });
    const res = await browser.tabs.sendMessage(t.tabId, { type: "captcha-inject", kind: t.kind, token });
    if (!res || !res.ok) {
      return { ok: false, error: "Couldn't fill that page \u2014 copy the token and paste it yourself." };
    }
    return { ok: true, callback: !!res.callback };
  } catch (e) {
    return { ok: false, error: "Couldn't reach that page \u2014 copy the token and paste it yourself." };
  }
}
async function adoptCaptchaResult(token, note) {
  const t = await readCaptchaTask();
  if (!t || t.status !== "solving") return { ok: true, task: t };
  if (!token) {
    const done2 = { ...t, status: "failed", endedAt: Date.now(), note: note || "The solve failed." };
    await saveCaptchaTask(done2);
    return { ok: true, task: done2 };
  }
  await saveCaptchaTask({ ...t, status: "solved", endedAt: Date.now(), token });
  const injected = await injectToken(t, token);
  const current = await readCaptchaTask();
  const done = {
    ...current,
    status: injected.ok ? "filled" : "solved",
    endedAt: Date.now(),
    callback: !!injected.callback,
    note: injected.ok ? null : injected.error
  };
  await saveCaptchaTask(done);
  return { ok: true, task: done };
}
async function inPage(msg, sender) {
  if (msg.type === "inpage-state") {
    return readCaptchaState();
  }
  if (msg.type === "inpage-domains") {
    const p = await emailPricing();
    return {
      ok: true,
      // The mainstream names first: they are what a sign-up form is usually
      // checked against, and two of them run to single digits, so the list has
      // to show what is left rather than offer a dead end.
      domains: (p.domains || []).slice().sort((a, b) => {
        const rank = (d2) => /^(gmail|outlook|hotmail|zoho)\./i.test(d2.domain || "") ? 0 : 1;
        return rank(a) - rank(b) || String(a.domain).localeCompare(String(b.domain));
      })
    };
  }
  if (msg.type === "inpage-buy-email") {
    const domain = String(msg.domain || "");
    const scope = "email:" + domain + ":" + originOf(sender.tab && sender.tab.url || "");
    const order = await buyEmail(domain, await intentKey(scope));
    if (!order || !order.address) {
      return { ok: false, error: "The inbox came back without an address \u2014 nothing was charged twice." };
    }
    await spendIntent(scope);
    return { ok: true, address: order.address, uuid: order.uuid || null };
  }
  if (msg.type === "inpage-accounts") {
    const keyword = String(msg.keyword || "").slice(0, 40);
    if (!keyword) return { ok: true, matches: [] };
    let matches = [];
    try {
      matches = await marketplaceMatches(keyword);
    } catch (e) {
      return { ok: true, matches: [] };
    }
    return {
      ok: true,
      keyword,
      cabinet: CABINET_URL,
      matches: matches.slice(0, 3),
      total: matches.length
    };
  }
  if (msg.type === "inpage-mail") {
    const messages = await emailMessages(String(msg.uuid || ""));
    return { ok: true, messages: Array.isArray(messages) ? messages : [] };
  }
  if (msg.type === "inpage-price") {
    const rates = await captchaRates();
    const table = rates && rates.rates ? rates.rates : rates;
    const row = table ? table[msg.captchaType] : null;
    const micro = row && (row.price_micro_usd ?? row.micro_usd ?? row.price);
    return { ok: true, price_micro_usd: micro ?? null };
  }
  const d = msg.detection || {};
  if (originOf(d.pageurl) !== originOf(sender.tab && sender.tab.url)) {
    return { ok: false, error: "That request did not come from the page it claims." };
  }
  return startCaptcha(sender.tab.id, d);
}
async function readCaptchaState() {
  return { ok: true, task: await settleOverdue(await readCaptchaTask()) };
}
async function settleOverdue(t) {
  if (!t || t.status !== "solving") return t;
  if (!t.deadline || Date.now() <= t.deadline) return t;
  const done = {
    ...t,
    status: "timeout",
    endedAt: Date.now(),
    note: "The solve took too long. It may still finish \u2014 check Captcha usage in your cabinet."
  };
  await saveCaptchaTask(done);
  return done;
}
async function readCaptchaTask() {
  const s = await browser.storage.local.get(CAPTCHA_KEY);
  return s[CAPTCHA_KEY] || null;
}
async function saveCaptchaTask(t) {
  await browser.storage.local.set({ [CAPTCHA_KEY]: t });
}
function tokenFrom(solution) {
  if (!solution) return null;
  if (typeof solution === "string") return solution;
  return solution.gRecaptchaResponse || solution.token || solution.text || solution.answer || null;
}
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (e) {
    return null;
  }
}
