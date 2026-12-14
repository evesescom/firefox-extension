import "../polyfill.js";
import {
  CABINET_URL,
  getToken,
  setToken,
  me,
  wallet,
  captchaResult,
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
  emailPricing,
  emailOrders,
  buyEmail,
  emailMessages,
  emailMarkRead,
  proxyOrders,
  proxyPricing,
  proxyLocations,
  buyProxy,
  proxyExtendOptions,
  extendProxy,
  captchaRates,
  listAccounts,
  accountShow,
  accountRequestCode,
  marketplaceOrders,
  marketplaceReveal
} from "../api.js";
import { createCombobox } from "./combobox.js";
import { countryLabel } from "./countries.js";
import { cached, remember, forgetAll, isFresh } from "./cache.js";
import { intentKey, spendIntent } from "../intents.js";
const $ = (id) => document.getElementById(id);
const BACKGROUND_TIMEOUT_MS = 25e3;
function wrongPackage() {
  let m = null;
  try {
    m = browser.runtime.getManifest();
  } catch (e) {
    return null;
  }
  if (!m || !m.background) return null;
  const builtForFirefox = !!m.background.scripts;
  const builtForChrome = !!m.background.service_worker;
  const isFirefox = typeof browser !== "undefined" && !!browser.contextualIdentities;
  if (builtForFirefox && !builtForChrome && !isFirefox) {
    return "This is the Firefox build, loaded in Chrome \u2014 so Chrome started no background at all. Remove it and load the dist/chrome folder instead.";
  }
  if (builtForChrome && !builtForFirefox && isFirefox) {
    return "This is the Chrome build, loaded in Firefox. Remove it and load dist/firefox/manifest.json instead.";
  }
  return null;
}
function send(msg) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(wrongPackage() || "The add-on's background didn't answer. Close this popup and open it again."));
    }, BACKGROUND_TIMEOUT_MS);
    Promise.resolve(browser.runtime.sendMessage(msg)).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
function screen(id) {
  for (const s of ["connect", "main"]) $(s).hidden = s !== id;
}
let panel = "sms";
const TRANSPORT_COPY = [
  [
    /receiving end does not exist|could not establish connection|message port closed/i,
    "The add-on's background stopped. Close this popup and open it again; if it keeps happening, reload the add-on."
  ],
  [
    /extension context invalidated/i,
    "The add-on was updated or reloaded. Close this popup and open it again."
  ]
];
function humanise(text) {
  for (const [pattern, copy2] of TRANSPORT_COPY) {
    if (pattern.test(text)) return copy2;
  }
  return text;
}
let dismissedError = "";
function fail(where, e) {
  const text = humanise(String(e && e.message || e));
  console.error("eveses Connect [" + where + "]", e);
  const prior = $("errbar").hidden ? "" : $("errtext").textContent;
  const sameWhere = prior.startsWith(where + ": ");
  const line = sameWhere && !prior.includes(text) ? prior + " \xB7 " + text : where + ": " + text;
  if (line === dismissedError) return text;
  $("errtext").textContent = line;
  $("errbar").hidden = false;
  return text;
}
function say(msg, kind, forPanel) {
  if (forPanel && forPanel !== panel) return;
  const el2 = $("result");
  el2.textContent = msg || "";
  el2.className = kind || "";
}
const dotState = {};
function refreshDot(name) {
  setTabDot(name, dotState[name] || "");
}
const priceable = (c) => typeof c === "number" && Number.isFinite(c);
const money = (c, cur = "USD") => {
  if (!priceable(c)) return "\u2014";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(c / 100);
  } catch (e) {
    return (c / 100).toFixed(2) + " " + cur;
  }
};
async function copy(text) {
  try {
    await navigator.clipboard.writeText(String(text));
    return true;
  } catch (e) {
    say("Couldn't copy \u2014 select it and press Ctrl+C.", "error");
    return false;
  }
}
function bind(el2, work) {
  el2.addEventListener("click", async () => {
    const from = panel;
    el2.disabled = true;
    try {
      await work();
    } catch (e) {
      if (e && e.status === 401) {
        disconnected(e);
        return;
      }
      say(fail(from, e), "error", from);
    } finally {
      if (el2.dataset.locked !== "1") el2.disabled = false;
    }
  });
}
function button(label, work, cls) {
  const b = document.createElement("button");
  b.className = "btn" + (cls ? " " + cls : "");
  b.textContent = label;
  bind(b, work);
  return b;
}
const COLLATOR = new Intl.Collator(void 0, { sensitivity: "base" });
function syncCode(node) {
  const has = !!String(node.textContent || "").trim();
  if (has) {
    node.tabIndex = 0;
    node.setAttribute("role", "button");
    node.title = "Copy";
  } else {
    node.removeAttribute("tabindex");
    node.removeAttribute("role");
    node.removeAttribute("title");
  }
}
function setCode(node, text) {
  node.textContent = text == null ? "" : String(text);
  if (node.__evesesCopyable) syncCode(node);
}
function copyable(node, textOf, after) {
  const act = async () => {
    const text = String(typeof textOf === "function" ? textOf() : textOf || "");
    if (!text) return;
    const ok = await copy(text);
    if (after) after(ok);
  };
  node.__evesesCopyable = true;
  syncCode(node);
  node.addEventListener("click", act);
  node.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    act();
  });
  return node;
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== void 0) n.textContent = text;
  return n;
}
const PREFS_KEY = "prefs";
let prefs = {};
async function loadPrefs() {
  try {
    const s = await browser.storage.local.get(PREFS_KEY);
    prefs = s && s[PREFS_KEY] || {};
  } catch (e) {
    prefs = {};
  }
}
function savePref(k, v) {
  if (prefs[k] === v) return;
  prefs[k] = v;
  browser.storage.local.set({ [PREFS_KEY]: prefs }).catch(() => {
  });
}
async function disconnected(e) {
  await setToken("");
  loaded.clear();
  loading.clear();
  await forgetAll();
  features = {};
  $("errbar").hidden = true;
  stopWatchers();
  resetPairing();
  screen("connect");
  $("connect-error").textContent = e && e.message ? String(e.message) : "Your key is no longer valid. Connect again.";
  $("connect-error").hidden = false;
}
function connectSay(text) {
  $("connect-error").textContent = humanise(text);
  $("connect-error").hidden = !text;
}
let testingKey = false;
function resetPairing() {
  $("pair-code").hidden = true;
  $("pair-code-value").textContent = "\xB7\xB7\xB7\xB7-\xB7\xB7\xB7\xB7";
  $("connect-btn").disabled = false;
}
bind($("connect-btn"), async () => {
  connectSay("");
  $("pair-code").hidden = false;
  $("pair-code-value").textContent = "\xB7\xB7\xB7\xB7-\xB7\xB7\xB7\xB7";
  let res;
  try {
    res = await send({ type: "pair" });
  } catch (e) {
    resetPairing();
    connectSay(String(e && e.message || e));
    return;
  } finally {
    $("pair-code").hidden = true;
  }
  if (!res || !res.ok) {
    connectSay(res && res.error || "Couldn't connect.");
    return;
  }
  await boot();
});
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.pairCode && changes.pairCode.newValue) {
    $("pair-code-value").textContent = changes.pairCode.newValue;
  }
  if (changes.token && changes.token.newValue && !testingKey) {
    resetPairing();
    boot();
  }
});
$("connect-manual").addEventListener("click", () => {
  $("manual").hidden = !$("manual").hidden;
});
bind($("save-token"), async () => {
  const t = $("token").value.trim();
  if (!t) {
    connectSay("Paste the key first.");
    return;
  }
  connectSay("");
  testingKey = true;
  await setToken(t);
  try {
    await me();
  } catch (e) {
    await setToken("");
    testingKey = false;
    connectSay(e.status === 401 ? "That key was refused. Check you copied all of it." : "Couldn't check that key \u2014 " + String(e.message || e));
    return;
  }
  testingKey = false;
  await boot();
});
bind($("settings-btn"), async () => {
  await setToken("");
  loaded.clear();
  loading.clear();
  features = {};
  $("errbar").hidden = true;
  stopWatchers();
  resetPairing();
  connectSay("");
  screen("connect");
});
const PANELS = ["sms", "email", "proxy", "captcha", "accounts"];
const loaded = /* @__PURE__ */ new Set();
const loading = /* @__PURE__ */ new Set();
let features = {};
function setTabDot(name, state) {
  const dot = $("dot-" + name);
  if (!dot) return;
  dotState[name] = state;
  if (name === panel) state = "";
  dot.className = "tdot" + (state ? " " + state : "");
  const tab = document.querySelector('.tab[data-tab="' + name + '"]');
  if (!tab) return;
  const says = { waiting: "in progress", done: "ready", failed: "failed" }[state];
  if (says) tab.setAttribute("aria-description", says);
  else tab.removeAttribute("aria-description");
}
const LOW_BALANCE_CENTS = 100;
async function refreshBalance() {
  const el2 = $("balance");
  if (!el2) return;
  try {
    const w = await wallet();
    const raw = w.available_balance ?? (w.balance === void 0 || w.balance === null ? null : Number(w.balance) - Number(w.held_balance || 0));
    if (raw === null || raw === void 0 || Number.isNaN(Number(raw))) {
      throw new Error("unreadable wallet payload");
    }
    const cents = Number(raw);
    el2.textContent = money(cents, w.currency || "USD");
    el2.className = "bal" + (cents < LOW_BALANCE_CENTS ? " low" : "");
    remember("balance", el2.textContent);
    el2.title = Number(w.held_balance || 0) > 0 ? "Available now \u2014 " + money(w.held_balance, w.currency || "USD") + " is held against live orders" : "Available balance";
  } catch (e) {
    el2.textContent = "\u2014";
    el2.className = "bal stale";
    el2.title = "Balance unavailable";
  }
}
function deadKey(res) {
  if (!res || res.ok || res.status !== 401) return false;
  disconnected(new Error(res.error || "Your key is no longer valid."));
  return true;
}
function openTab(name) {
  panel = name;
  savePref("tab", name);
  for (const p of PANELS) $("panel-" + p).hidden = p !== name;
  for (const b of document.querySelectorAll(".tab")) {
    const on = b.dataset.tab === name;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  say("");
  for (const p of PANELS) if (p !== name) refreshDot(p);
  setTabDot(name, dotState[name] || "");
  if (loaded.has(name)) {
    if (REFRESHERS[name]) {
      REFRESHERS[name]().catch((e) => {
        if (e && e.status === 401) disconnected(e);
      });
    }
    return;
  }
  if (loading.has(name)) return;
  loading.add(name);
  const mine = session;
  LOADERS[name]().then(() => {
    if (mine === session) loaded.add(name);
  }).catch((e) => {
    if (mine !== session) return;
    if (e && e.status === 401) return disconnected(e);
    say(fail(name, e), "error", name);
  }).finally(() => loading.delete(name));
}
let smsCurrency = "USD";
let chosenService = null;
let countryCb, serviceCb;
const smsItems = (countries) => countries.map((c) => ({
  value: String(c.country || c),
  label: countryLabel(c.country || c),
  sub: c.min_price_cents ? money(c.min_price_cents) : ""
})).sort((a, b) => COLLATOR.compare(a.label, b.label));
async function loadSms() {
  const known = await cached("smsCountries");
  if (known) {
    countryCb.setItems(smsItems(known));
    restoreCountry();
  }
  if (known && await isFresh("smsCountries")) return;
  const { countries } = await numbersSummary("activation");
  countryCb.setItems(smsItems(countries));
  remember("smsCountries", countries);
  restoreCountry();
  watchSms();
}
function restoreCountry() {
  if (countryCb.value || !prefs.smsCountry) return;
  countryCb.select(prefs.smsCountry);
}
const SITE_SERVICE = {
  x: "twitter",
  twitter: "twitter",
  fb: "facebook",
  messenger: "facebook",
  chatgpt: "openai",
  openai: "openai",
  live: "microsoft",
  outlook: "microsoft",
  gmail: "google",
  youtube: "google",
  wa: "whatsapp"
};
const HOST_NOISE = /* @__PURE__ */ new Set([
  "www",
  "web",
  "m",
  "mobile",
  "app",
  "accounts",
  "account",
  "login",
  "signup",
  "auth",
  "id",
  "my",
  "secure",
  "com",
  "org",
  "net",
  "co",
  "io",
  "ai"
]);
async function siteService(offered) {
  const origin = await currentOrigin();
  if (!origin || !/^https?:/.test(origin)) return null;
  const labels = new URL(origin).hostname.toLowerCase().split(".").filter((l) => l && !HOST_NOISE.has(l));
  for (const l of labels.reverse()) {
    const want = SITE_SERVICE[l] || l;
    if (offered.has(want)) return want;
  }
  return null;
}
async function pickService(items) {
  if (serviceCb.value) return;
  const offered = new Set(items.map((i) => String(i.value)));
  const fromSite = await siteService(offered);
  if (serviceCb.value) return;
  if (fromSite && serviceCb.select(fromSite)) return;
  if (prefs.smsService) serviceCb.select(prefs.smsService);
}
async function onCountry(code) {
  serviceCb.clear();
  serviceCb.disable(true);
  chosenService = null;
  $("sms-price").textContent = "";
  $("sms-meta").hidden = true;
  $("sms-advisory").hidden = true;
  $("sms-buy").disabled = true;
  if (!code) return;
  savePref("smsCountry", code);
  const pricing = await numbersPricing(code, "activation");
  if (countryCb.value !== code) return;
  smsCurrency = pricing.currency;
  const items = [];
  let unreadable = 0;
  for (const s of pricing.services) {
    if (s && s.durations !== void 0 && s.durations !== null && !Array.isArray(s.durations)) {
      unreadable++;
      continue;
    }
    const d = (s.durations || [])[0];
    if (!d || typeof d.price !== "number") continue;
    const pct = deliveryShort(d);
    items.push({
      value: s.name,
      label: (s.label || s.name) + (d.is_voip ? " \xB7 VoIP" : ""),
      sub: money(d.price, smsCurrency) + pct,
      service: s,
      duration: d
    });
  }
  if (!items.length) {
    say("Nothing priced for that country right now.", "error", "sms");
    return;
  }
  serviceCb.setItems(items.sort((a, b) => a.label.localeCompare(b.label)));
  serviceCb.disable(false);
  await pickService(items);
}
const DELIVERY_MIN_SAMPLES = 10;
function deliveryText(d) {
  if (!d || typeof d.delivery !== "number") return "";
  const n = typeof d.delivery_samples === "number" ? d.delivery_samples : 0;
  if (n < DELIVERY_MIN_SAMPLES) return " \xB7 delivery not measured yet";
  return " \xB7 " + Math.round(d.delivery * 100) + "% delivery (" + n + ")";
}
function deliveryShort(d) {
  if (!d || typeof d.delivery !== "number") return "";
  const n = typeof d.delivery_samples === "number" ? d.delivery_samples : 0;
  if (n < DELIVERY_MIN_SAMPLES) return " \xB7 no data";
  return " \xB7 " + Math.round(d.delivery * 100) + "%";
}
function onService(_v, item) {
  chosenService = item || null;
  const adv = $("sms-advisory");
  if (!item) {
    $("sms-price").textContent = "";
    $("sms-meta").hidden = true;
    adv.hidden = true;
    $("sms-buy").disabled = true;
    return;
  }
  savePref("smsService", item.value);
  const d = item.duration;
  $("sms-price").textContent = money(d.price, smsCurrency);
  const meta = (deliveryText(d) + (d.is_voip ? " \xB7 VoIP" : "") + (typeof d.count === "number" ? " \xB7 " + d.count + " left" : "")).replace(/^ · /, "");
  $("sms-meta").textContent = meta;
  $("sms-meta").hidden = !meta;
  const a = item.service.geo_advisory;
  adv.textContent = a ? typeof a === "string" ? a : a.message || "" : "";
  adv.hidden = !adv.textContent;
  $("sms-buy").disabled = false;
}
bind($("sms-buy"), async () => {
  if (!chosenService) return;
  const scope = "sms:" + countryCb.value + ":" + chosenService.value;
  const key = await intentKey(scope);
  say("Buying\u2026", null, "sms");
  const order = await buyNumber({
    country: countryCb.value,
    service: chosenService.value,
    durationMinutes: chosenService.duration.duration,
    idempotencyKey: key
  });
  await spendIntent(scope);
  if (order.phone) {
    const ok = await copy(order.phone);
    say(ok ? order.phone + " \u2014 copied, waiting for the code" : order.phone, "ok", "sms");
  } else if (order && (order.order_id || order.uuid)) {
    say("Bought \u2014 the number is being assigned, it will appear below.", "ok", "sms");
  } else {
    say(
      "The order went through but eveses sent back something we couldn't read \u2014 check the list below before buying again.",
      "error",
      "sms"
    );
  }
  await refreshSms();
  watchSms();
  refreshBalance();
});
const LIVE = ["pending", "waiting_sms", "sms_received", "active"];
const DEAD = ["completed", "canceled", "cancelled", "expired", "banned", "failed", "refunded"];
let countdowns = [];
let smsDrawn = "";
function cancelAllowed(o, now, until) {
  if (o.mode === "rent") {
    if (o.rent_refundable === false) return false;
    return !!o.cancelable_until && now < Date.parse(o.cancelable_until);
  }
  return now < until;
}
let announcedCodes = "";
async function refreshSms() {
  const orders = await numberOrders();
  const live = orders.filter((o) => {
    const st = String(o.status || "").toLowerCase();
    return LIVE.includes(st) || !DEAD.includes(st);
  });
  const arrived = live.some((o) => o.last_sms && (o.last_sms.code || o.last_sms.text));
  setTabDot("sms", arrived ? "done" : live.length ? "waiting" : "");
  const codes = live.filter((o) => o.last_sms && (o.last_sms.code || o.last_sms.text)).map((o) => String(o.order_id || o.uuid)).sort().join(",");
  if (codes && codes !== announcedCodes) {
    const one = live.find((o) => o.last_sms && o.last_sms.code);
    say(one && one.last_sms.code ? "Code arrived: " + one.last_sms.code : "A message arrived.", "ok", "sms");
  }
  announcedCodes = codes;
  if (panel !== "sms") return live;
  const drawn = JSON.stringify(live);
  if (drawn === smsDrawn && $("sms-orders").childElementCount === live.length) return live;
  smsDrawn = drawn;
  for (const t of countdowns) clearInterval(t);
  countdowns = [];
  const list = $("sms-orders");
  list.replaceChildren();
  $("sms-empty").hidden = live.length > 0;
  for (const o of live) list.append(smsRow(o));
  return live;
}
function smsRow(o) {
  const id = o.order_id || o.uuid;
  const li = document.createElement("li");
  const sms = o.last_sms || null;
  const code = sms && sms.code || null;
  const text = sms && sms.text || null;
  const arrived = !!(code || text);
  const status = el("span", "status " + (arrived ? "done" : "waiting"));
  const main = el("div", "row-main");
  main.append(el("div", "row-title", o.phone || "assigning a number\u2026"));
  main.append(el("div", "row-sub", arrived ? (o.service || "") + " \xB7 arrived" : (o.service || "") + (o.phone ? " \xB7 waiting for the code" : " \xB7 waiting for a number")));
  if (!code && text) {
    const t = el("div", "row-sub", text);
    t.title = text;
    main.append(t);
  }
  if (code) {
    const c = copyable(
      el("span", "code", code),
      code,
      (ok) => ok && say("Code copied.", "ok", "sms")
    );
    main.append(c);
  }
  const actions = el("div", "row-actions");
  const now = Date.now();
  const after = o.cancelable_after ? Date.parse(o.cancelable_after) : 0;
  const until = o.cancelable_until ? Date.parse(o.cancelable_until) : Infinity;
  if (!arrived && cancelAllowed(o, now, until)) {
    const b = button("Cancel", async () => {
      try {
        const res = await cancelNumber(id);
        const status2 = String(res && res.status || "");
        if (/cancel/.test(status2)) {
          say("Cancelled \u2014 hold released.", "ok", "sms");
        } else if (status2 === "completed") {
          say("A code had already arrived; the order was completed and charged.", "error", "sms");
        } else {
          say("The cancel went through, but the order's state is unclear \u2014 check the list.", void 0, "sms");
        }
      } catch (e) {
        const p = e.payload || {};
        if (p.error === "sms_already_arrived" && p.sms) {
          say("A code arrived just now \u2014 the number is yours.", "ok", "sms");
        } else {
          throw e;
        }
      }
      await refreshSms();
      refreshBalance();
    });
    if (now < after) {
      b.disabled = true;
      const tick = () => {
        const left = Math.ceil((after - Date.now()) / 1e3);
        if (left <= 0) {
          b.disabled = false;
          delete b.dataset.left;
          b.removeAttribute("title");
          clearInterval(t);
          return;
        }
        b.dataset.left = String(left);
        b.title = "Cancel opens in " + left + "s";
      };
      const t = setInterval(tick, 1e3);
      countdowns.push(t);
      tick();
    }
    actions.append(b);
  }
  if (code || o.status === "sms_received") {
    actions.append(button("Done", async () => {
      await finishNumber(id);
      say("Closed.", "ok", "sms");
      await refreshSms();
      refreshBalance();
    }));
  }
  const offer = o.another_code;
  if (arrived && o.mode !== "rent" && offer && offer.available && LIVE.includes(o.status)) {
    const price = Number(offer.price_cents || 0);
    const label = offer.is_free ? "Another code" : "Another code \xB7 " + money(price);
    actions.append(button(label, async () => {
      const res = await anotherCode(id, offer.is_free ? void 0 : price);
      if (res && res.retried) {
        say(offer.is_free ? "Asked for another code \u2014 watch this row." : "Asked for another code; " + money(res.charged_cents || price) + " charged.", "ok", "sms");
      } else {
        say("The number did not accept another request right now \u2014 try again in a minute.", void 0, "sms");
      }
      await refreshSms();
      refreshBalance();
    }));
  }
  if (o.mode === "rent" && LIVE.includes(o.status)) {
    actions.append(button("Extend", async () => {
      const opts = await numberExtendOptions(id);
      const terms = (opts && Array.isArray(opts.options) ? opts.options : []).filter((t) => Number(t.duration_minutes) > 0 && priceable(Number(t.price_cents)));
      if (terms.length === 0) {
        say("This rental can't be extended from here \u2014 its supplier doesn't sell more time on the same number.", void 0, "sms");
        return;
      }
      chooseTerm("Extend " + (o.phone || "this rental"), terms.map((t) => ({
        label: "+" + termLabel(Number(t.duration_minutes)),
        price: Number(t.price_cents),
        run: async () => {
          await extendNumber(id, Number(t.duration_minutes));
          say("Extended by " + termLabel(Number(t.duration_minutes)) + ".", "ok", "sms");
          await refreshSms();
          refreshBalance();
        }
      })), "sms");
    }));
  }
  li.append(status, main, actions);
  return li;
}
function termLabel(minutes) {
  if (minutes % 1440 === 0) {
    const d = minutes / 1440;
    return d + (d === 1 ? " day" : " days");
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return h + (h === 1 ? " hour" : " hours");
  }
  return minutes + " min";
}
function chooseTerm(title, terms, forPanel) {
  const box = el("div", "terms");
  for (const t of terms) {
    const b = button(t.label + " \xB7 " + money(t.price), async () => {
      closeModal();
      try {
        await t.run();
      } catch (e) {
        if (e && e.status === 401) {
          disconnected(e);
          return;
        }
        say(fail(forPanel, e), "error", forPanel);
      }
    }, "block");
    box.append(b);
  }
  openModal(title, box);
}
let session = 0;
function stopWatchers() {
  session++;
  if (offPanelTimer) {
    clearTimeout(offPanelTimer);
    offPanelTimer = null;
  }
  for (const t of countdowns) clearInterval(t);
  countdowns = [];
  smsDrawn = "";
  if (smsTimer) {
    clearInterval(smsTimer);
    smsTimer = null;
  }
  if (emailTimer) {
    clearInterval(emailTimer);
    emailTimer = null;
  }
  if (captchaTimer) {
    clearInterval(captchaTimer);
    captchaTimer = null;
  }
  stopInboxPoll();
}
let smsTimer = null;
let smsQuiet = 0;
function watchSms() {
  if (smsTimer) return;
  smsQuiet = 0;
  const mine = session;
  refreshSms().catch(() => {
  });
  smsTimer = setInterval(async () => {
    if (mine !== session) {
      clearInterval(smsTimer);
      smsTimer = null;
      return;
    }
    try {
      const live = await refreshSms();
      smsQuiet = live.length ? 0 : smsQuiet + 1;
      if (smsQuiet >= 5) {
        clearInterval(smsTimer);
        smsTimer = null;
      }
    } catch (e) {
      smsQuiet = 0;
      if (e.status === 429) {
        clearInterval(smsTimer);
        smsTimer = null;
        const wait = Math.min(120, Math.max(5, Number(e.retryAfter) || 30));
        say("Checking again in " + wait + "s.", "", "sms");
        setTimeout(() => {
          if (mine === session) watchSms();
        }, wait * 1e3);
        return;
      }
      if (e.status === 401) {
        clearInterval(smsTimer);
        smsTimer = null;
        return disconnected(e);
      }
      setTabDot("sms", "failed");
      say(fail("sms", e), "error", "sms");
    }
  }, 5e3);
}
let domainCb, chosenDomain = null;
async function loadEmail() {
  if (features.emails === false) {
    $("email-disabled").hidden = false;
    $("email-buy").disabled = true;
    $("email-domain").disabled = true;
    $("email-empty").hidden = true;
    return;
  }
  const p = await emailPricing();
  domainCb.setItems(
    (p.domains || []).filter((d) => d.available === void 0 || d.available === null || Number(d.available) > 0).map((d) => ({
      value: d.domain || d.name || String(d),
      label: d.domain || d.name || String(d),
      sub: money(d.price_cents ?? d.user_price_cents, p.currency),
      price: d.price_cents ?? d.user_price_cents
    }))
  );
  if (!domainCb.value && prefs.emailDomain) domainCb.select(prefs.emailDomain);
  await refreshEmail();
}
const mailSeen = /* @__PURE__ */ new Map();
async function refreshEmail() {
  const orders = await emailOrders();
  const looking = panel === "email";
  if (looking) {
    for (const o of orders) mailSeen.set(o.uuid, Number(o.message_count || 0));
  }
  const fresh = orders.some(
    (o) => Number(o.message_count || 0) > (mailSeen.get(o.uuid) ?? 0)
  );
  setTabDot("email", fresh ? "done" : "");
  if (!looking) return orders.length;
  const list = $("email-list");
  list.replaceChildren();
  $("email-empty").hidden = orders.length > 0;
  for (const o of orders) list.append(emailRow(o));
  return orders.length;
}
function emailRow(o) {
  const li = document.createElement("li");
  const n = Number(o.message_count || 0);
  const dead = ["expired", "failed", "released", "cancelled", "canceled"].includes(String(o.status || "").toLowerCase());
  li.append(el("span", "status " + (dead ? "failed" : n ? "done" : "waiting")));
  const main = el("div", "row-main");
  main.append(el("div", "row-title", o.address || "Inbox"));
  main.append(el(
    "div",
    "row-sub",
    dead ? statusText(o.status) : n ? n + (n === 1 ? " message" : " messages") : "waiting for mail"
  ));
  li.append(main);
  const actions = el("div", "row-actions");
  actions.append(button("Copy", async () => {
    if (!o.address) {
      return say("There's no address on this inbox yet.", "error", "email");
    }
    const ok = await copy(o.address);
    if (ok) say("Address copied.", "ok", "email");
  }));
  if (!dead) actions.append(button("Open", () => openInbox(o), "primary"));
  li.append(actions);
  return li;
}
bind($("email-buy"), async () => {
  if (!chosenDomain) return;
  const scope = "email:" + chosenDomain.value;
  const key = await intentKey(scope);
  say("Renting\u2026", null, "email");
  const order = await buyEmail(chosenDomain.value, key);
  await spendIntent(scope);
  if (order.address) {
    const ok = await copy(order.address);
    say(ok ? order.address + " \u2014 copied" : order.address, "ok", "email");
  } else if (order && order.uuid) {
    say("Rented \u2014 the address will appear below.", "ok", "email");
  } else {
    say(
      "The order went through but eveses sent back something we couldn't read \u2014 check the list below before renting again.",
      "error",
      "email"
    );
  }
  await refreshEmail();
  watchEmail();
  refreshBalance();
});
let emailTimer = null;
let emailQuiet = 0;
function watchEmail() {
  if (emailTimer) return;
  emailQuiet = 0;
  const mine = session;
  refreshEmail().catch(() => {
  });
  emailTimer = setInterval(async () => {
    if (mine !== session) {
      clearInterval(emailTimer);
      emailTimer = null;
      return;
    }
    try {
      const n = await refreshEmail();
      emailQuiet = n ? 0 : emailQuiet + 1;
      if (emailQuiet > 60) {
        clearInterval(emailTimer);
        emailTimer = null;
      }
    } catch (e) {
      if (e.status === 401) {
        clearInterval(emailTimer);
        emailTimer = null;
        return disconnected(e);
      }
      setTabDot("email", "failed");
      say(fail("email", e), "error", "email");
    }
  }, 7e3);
}
let inboxGeneration = 0;
let inboxTimer = null;
let readingMessage = false;
function stopInboxPoll() {
  if (inboxTimer) {
    clearInterval(inboxTimer);
    inboxTimer = null;
  }
  readingMessage = false;
}
async function openInbox(order) {
  const mine = ++inboxGeneration;
  stopInboxPoll();
  openModal(order.address, el("p", "hint", "Loading\u2026"));
  let messages;
  try {
    messages = await emailMessages(order.uuid);
  } catch (e) {
    if (mine !== inboxGeneration || $("modal").hidden) return;
    const box2 = document.createDocumentFragment();
    box2.append(el("p", "error", humanise(String(e.message || e))));
    box2.append(button("Try again", () => openInbox(order), "block"));
    openModal(order.address, box2);
    fail("email", e);
    return;
  }
  if (mine !== inboxGeneration || $("modal").hidden) return;
  if (!inboxTimer) {
    inboxTimer = setInterval(() => {
      if ($("modal").hidden || mine !== inboxGeneration) return stopInboxPoll();
      if (readingMessage) return;
      openInbox(order);
    }, 8e3);
  }
  const box = document.createDocumentFragment();
  if (!messages.length) {
    box.append(el("p", "empty", "Nothing has arrived yet."));
  }
  for (const m of messages) {
    const row = el("div", "msg" + (m.is_read ? "" : " unread"));
    const top = el("div", "msg-top");
    top.append(el("span", null, m.service || m.from || ""));
    top.append(el("span", null, (m.received_at || "").slice(0, 16).replace("T", " ")));
    row.append(top);
    row.append(el("div", "msg-subject", m.subject || "(no subject)"));
    if (m.otp) {
      const c = copyable(
        el("span", "code", m.otp),
        m.otp,
        (ok) => ok && say("Code copied.", "ok", "email")
      );
      c.addEventListener("click", (e) => e.stopPropagation());
      row.append(c);
    }
    if (m.link) {
      const a = button("Open the link", async () => {
        await browser.tabs.create({ url: m.link });
      });
      a.addEventListener("click", (e) => e.stopPropagation());
      row.append(a);
    }
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    const open = () => {
      readingMessage = true;
      openModal(m.subject || order.address, messageView(m, order));
      emailMarkRead(order.uuid, m.id).catch((e) => fail("email", e));
    };
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    box.append(row);
  }
  openModal(order.address, box);
}
function messageView(m, order) {
  const frag = document.createDocumentFragment();
  if (order) {
    frag.append(button("\u2190 All messages", () => {
      readingMessage = false;
      return openInbox(order);
    }, "block"));
  }
  frag.append(el("div", "msg-top", (m.from || "") + "  \xB7  " + (m.received_at || "").slice(0, 16).replace("T", " ")));
  if (m.otp) {
    const c = copyable(
      el("span", "code", m.otp),
      m.otp,
      (ok) => ok && say("Code copied.", "ok", "email")
    );
    frag.append(c);
  }
  frag.append(el("div", "msg-body", messageBody(m)));
  for (const l of Array.isArray(m.links) ? m.links : []) {
    frag.append(button(l.label || l.text || l.url || "Open link", async () => {
      await browser.tabs.create({ url: l.url || l });
    }, "block"));
  }
  return frag;
}
let modalReturn = null;
function openModal(title, content) {
  const first = $("modal").hidden;
  $("modal-title").textContent = title;
  $("modal-body").replaceChildren(content);
  $("modal").hidden = false;
  if (first) {
    modalReturn = document.activeElement;
    $("main").inert = true;
    const card = document.querySelector(".modal-card");
    card.tabIndex = -1;
    card.focus();
  }
}
function closeModal() {
  if ($("modal").hidden) return;
  inboxGeneration++;
  stopInboxPoll();
  $("modal").hidden = true;
  $("main").inert = false;
  if (modalReturn && modalReturn.isConnected && modalReturn.focus) modalReturn.focus();
  else {
    const first = document.querySelector('.tab[aria-selected="true"]');
    if (first && first.focus) first.focus();
  }
  modalReturn = null;
}
$("errclear").addEventListener("click", () => {
  dismissedError = $("errtext").textContent;
  $("errbar").hidden = true;
});
$("modal-close").addEventListener("click", closeModal);
$("modal").addEventListener("click", (e) => {
  if (e.target === $("modal")) closeModal();
});
document.addEventListener("keydown", (e) => {
  if ($("modal").hidden) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key !== "Tab") return;
  const f = $("modal").querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (!f.length) return;
  const first2 = f[0];
  const last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first2) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first2.focus();
  }
});
function messageBody(m) {
  const plain = (m.body_text || m.text || "").trim();
  if (plain) return plain;
  const html = m.body_html || m.body || "";
  if (!html) return "(empty)";
  if (!/<[a-z][\s\S]*>/i.test(html)) return html;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    for (const junk of doc.querySelectorAll("script, style, noscript, head, template")) {
      junk.remove();
    }
    for (const block of doc.querySelectorAll("p, div, br, tr, li, h1, h2, h3, h4, table")) {
      block.append(doc.createTextNode("\n"));
    }
    const text = (doc.body && doc.body.textContent ? doc.body.textContent : "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return text || "(nothing but markup \u2014 open it in your mail client)";
  } catch (e) {
    return html;
  }
}
let proxyCountryCb, proxyGbCb, chosenGb = null;
async function loadProxy() {
  if (features.proxy === false) {
    $("proxy-disabled").hidden = false;
    $("proxy-buy").disabled = true;
    $("proxy-gb").disabled = true;
    $("proxy-country").disabled = true;
    $("master").disabled = true;
    $("master").setAttribute("aria-disabled", "true");
    $("proxy-sub").textContent = "Not on your plan.";
    return;
  }
  masterSpoke = false;
  const [ordersRes, pricingRes, masterRes] = await Promise.allSettled([
    proxyOrders(),
    proxyPricing(),
    send({ type: "master-proxy-get" })
  ]);
  if (masterRes.status === "fulfilled") {
    paintMaster(masterRes.value);
  } else {
    $("proxy-sub").textContent = "Can't tell whether the proxy is on \u2014 reopen the panel.";
    setTabDot("proxy", "failed");
    masterSpoke = true;
  }
  const pricing = pricingRes.status === "fulfilled" ? pricingRes.value : { residential: [], currency: "USD" };
  if (pricingRes.status === "rejected") {
    say(fail("proxy", pricingRes.reason), "error", "proxy");
  }
  if (ordersRes.status === "rejected") {
    $("proxy-traffic").textContent = "\u2014";
    say(fail("proxy", ordersRes.reason), "error", "proxy");
  }
  const data = ordersRes.status === "fulfilled" ? ordersRes.value : null;
  const res = data && data.residential;
  const usable = res && typeof res === "object" && !Array.isArray(res) && res.host && res.username && res.password;
  if (res && !usable) {
    $("proxy-creds").value = "";
    $("proxy-traffic").textContent = "\u2014";
    say("Couldn't read your proxy details \u2014 nothing was changed.", "error", "proxy");
    fail("proxy", "Couldn't read your proxy details \u2014 nothing was changed.");
  }
  if (usable) {
    const port = res.ports && res.ports.http || 12321;
    $("proxy-creds").value = res.host + ":" + port + ":" + res.username + ":" + res.password;
    const left = Number(res.traffic_gb_available) || 0;
    const used = Number(res.traffic_gb_used) || 0;
    const shown = Math.max(0, left);
    $("proxy-traffic").textContent = shown.toFixed(2) + " GB";
    const total = shown + Math.max(0, used);
    const pct = total > 0 ? Math.min(100, Math.max(0, shown / total * 100)) : 0;
    $("proxy-bar").style.width = pct + "%";
    if (shown <= 0) {
      setTabDot("proxy", "failed");
      if (!masterSpoke) {
        $("proxy-sub").textContent = "No traffic left \u2014 routing will fail until you top up.";
      }
    }
  } else if (!res) {
    $("proxy-traffic").textContent = "none";
  }
  paintIps(data && Array.isArray(data.orders) ? data.orders : null);
  try {
    const locs = await proxyLocations("residential");
    proxyCountryCb.setItems(
      locs.map((l) => ({
        value: String(l.code || l.id || l.country || "").toLowerCase(),
        label: l.name || countryLabel(l.code || l.country)
      })).filter((i) => i.value).sort((a, b) => a.label.localeCompare(b.label))
    );
  } catch (e) {
    proxyCountryCb.setItems([]);
    say(fail("proxy", e), "error", "proxy");
  }
  proxyGbCb.setItems(
    (pricing.residential || []).map((p) => ({
      value: String(p.gb),
      label: p.gb + " GB",
      sub: money(p.total_cents, pricing.currency),
      plan: p
    }))
  );
}
function paintIps(orders) {
  const ul = $("proxy-ips");
  if (!ul) return;
  if (orders === null) {
    ul.replaceChildren();
    $("proxy-ips-block").hidden = true;
    return;
  }
  const live = orders.filter((o) => o && o.kind !== "metered" && o.status === "active" && Array.isArray(o.proxies) && o.proxies.length > 0);
  ul.replaceChildren(...live.map(ipRow));
  $("proxy-ips-empty").hidden = live.length > 0;
  $("proxy-ips-block").hidden = live.length === 0;
}
function ipRow(o) {
  const li = document.createElement("li");
  const loc = o.location || {};
  const where = [loc.city, loc.country || (loc.country_code ? countryLabel(loc.country_code) : null)].filter(Boolean).join(", ");
  const kind = String(o.type || "proxy");
  const count = o.proxies.length;
  const expires = o.expires_at ? new Date(o.expires_at) : null;
  const main = el("div", "row-main");
  main.append(el("div", "row-title", kind.charAt(0).toUpperCase() + kind.slice(1) + " \xB7 " + count + (count === 1 ? " IP" : " IPs") + (where ? " \xB7 " + where : "")));
  main.append(el("div", "row-sub", expires && !Number.isNaN(expires.getTime()) ? "until " + expires.toLocaleDateString() + (o.auto_extend ? " \xB7 renews itself" : "") : ""));
  const lines = o.proxies.filter((p) => p && p.ip && p.port && p.username && p.password).map((p) => p.ip + ":" + p.port + ":" + p.username + ":" + p.password);
  const actions = el("div", "row-actions");
  if (lines.length > 0) {
    actions.append(button("Copy", async () => {
      const ok = await copy(lines.join("\n"));
      say(ok ? lines.length === 1 ? "Address copied." : lines.length + " addresses copied, one per line." : "Couldn't copy \u2014 try again.", ok ? "ok" : "error", "proxy");
    }));
  }
  if (o.extendable) {
    actions.append(button("Extend", async () => {
      const opts = (await proxyExtendOptions(o.uuid)).filter((t) => Number(t.days) > 0 && priceable(Number(t.price_cents)));
      if (opts.length === 0) {
        say("No extension is on sale for these IPs right now.", void 0, "proxy");
        return;
      }
      chooseTerm("Extend " + kind + " IPs", opts.map((t) => ({
        label: "+" + t.days + (Number(t.days) === 1 ? " day" : " days"),
        price: Number(t.price_cents),
        run: async () => {
          await extendProxy(o.uuid, Number(t.days));
          say("Extended by " + t.days + " days \u2014 same addresses.", "ok", "proxy");
          await loadProxy();
          refreshBalance();
        }
      })), "proxy");
    }));
  }
  li.append(el("span", "status done"), main, actions);
  return li;
}
let masterSpoke = false;
function paintMaster(state) {
  const unknown = !state || state.ok === false || typeof state.on !== "boolean";
  if (unknown) {
    $("master").setAttribute("aria-checked", "false");
    $("master").disabled = false;
    $("proxy-sub").textContent = "Can't tell whether routing is on \u2014 close this window and open it again.";
    if (state && state.error) fail("proxy", state.error);
    setTabDot("proxy", "failed");
    masterSpoke = true;
    return;
  }
  if (state.lapsed) {
    $("master").setAttribute("aria-checked", "false");
    $("proxy-sub").textContent = "Routing stopped \u2014 this browser is back on your own connection.";
    setTabDot("proxy", "failed");
    masterSpoke = true;
    return;
  }
  const on = !!state.on;
  $("master").setAttribute("aria-checked", String(on));
  $("proxy-sub").textContent = on ? state.fault || "On \u2014 leaving from " + String(state.country || "any").toUpperCase() : "Off \u2014 you're on your own connection";
  if (on && state.fault) {
    setTabDot("proxy", "failed");
    say(state.fault, "error", "proxy");
    masterSpoke = true;
    return;
  }
  setTabDot("proxy", on ? "done" : "");
}
let masterBusy = false;
$("master").addEventListener("click", async () => {
  const sw = $("master");
  if (masterBusy) return;
  masterBusy = true;
  const turningOn = sw.getAttribute("aria-checked") !== "true";
  sw.dataset.busy = "true";
  try {
    const res = await send({
      type: "master-proxy-set",
      on: turningOn,
      country: proxyCountryCb.value
    });
    if (!res || !res.ok) {
      if (deadKey(res)) return;
      say(res && res.error || "Couldn't switch that.", "error", "proxy");
      return;
    }
    paintMaster(res);
    if (res.fault) {
      say(res.fault, "error", "proxy");
    } else {
      say(turningOn ? res.exit_ip ? "Routing through the proxy \u2014 leaving from " + res.exit_ip : "Routing through the proxy." : "Back on your own connection.", "ok", "proxy");
    }
  } catch (e) {
    say(fail("proxy", e), "error", "proxy");
  } finally {
    masterBusy = false;
    delete sw.dataset.busy;
  }
});
bind($("proxy-show"), async () => {
  const el2 = $("proxy-creds");
  if (!el2.value) {
    return say("Nothing to show \u2014 no proxy subscription on this account.", "error", "proxy");
  }
  const showing = el2.type === "text";
  el2.type = showing ? "password" : "text";
  $("proxy-show").textContent = showing ? "Show" : "Hide";
});
bind($("proxy-copy"), async () => {
  const value = $("proxy-creds").value;
  if (!value) {
    return say("Nothing to copy \u2014 no proxy subscription on this account.", "error", "proxy");
  }
  const ok = await copy(value);
  if (ok) say("Copied.", "ok", "proxy");
});
bind($("proxy-open"), async () => {
  const res = await send({ type: "open-proxy-container", country: proxyCountryCb.value });
  if (deadKey(res)) return;
  if (!res || !res.ok) return say(res && res.error || "Failed to open", "error", "proxy");
  if (res.whole_browser) {
    paintMaster({ on: true, country: res.country });
    say("This browser is now routed" + (res.country ? " through " + String(res.country).toUpperCase() : "") + " \u2014 the tab shows the exit IP.", "ok", "proxy");
  } else {
    say("Container open \u2014 the tab shows the exit IP.", "ok", "proxy");
  }
});
bind($("proxy-buy"), async () => {
  if (!chosenGb) return;
  const scope = "proxy:gb:" + String(chosenGb.plan.gb);
  const key = await intentKey(scope);
  say("Buying\u2026", null, "proxy");
  const bought = await buyProxy({ type: "residential", gb: Number(chosenGb.plan.gb) }, key);
  await spendIntent(scope);
  if (bought && typeof bought === "object" && !Array.isArray(bought)) {
    say("Traffic added.", "ok", "proxy");
  } else {
    say(
      "The order went through but eveses sent back something we couldn't read \u2014 check your traffic before buying again.",
      "error",
      "proxy"
    );
  }
  loaded.delete("proxy");
  if (!loading.has("proxy")) {
    loading.add("proxy");
    try {
      await loadProxy();
      loaded.add("proxy");
    } finally {
      loading.delete("proxy");
    }
  }
  refreshBalance();
});
async function renderWebrtc() {
  const box = $("webrtc-toggle");
  const res = await send({ type: "webrtc-get" });
  if (!res || !res.available) {
    box.disabled = true;
    box.indeterminate = true;
    $("webrtc-note").textContent = "This browser won't let an add-on read or change that setting.";
    return;
  }
  box.indeterminate = false;
  box.checked = !!res.on;
  if (res.levelOfControl === "controlled_by_other_extensions") {
    box.disabled = true;
    $("webrtc-note").textContent = "Another add-on controls the WebRTC setting.";
  }
}
$("webrtc-toggle").addEventListener("change", async (e) => {
  const on = e.target.checked;
  try {
    const res = await send({ type: "webrtc-set", on });
    if (!res || !res.ok) {
      e.target.checked = !on;
      if (deadKey(res)) return;
      return say(res && res.error || "Couldn't change that.", "error", "proxy");
    }
    e.target.checked = !!res.on;
    say(
      res.on ? "WebRTC restricted browser-wide." : "WebRTC is still at the browser default.",
      res.on === on ? "ok" : "error",
      "proxy"
    );
  } catch (err) {
    e.target.checked = !on;
    say(fail("proxy", err), "error", "proxy");
  }
});
let detection = null, rates = null, captchaTimer = null;
async function loadCaptcha() {
  if (features.captcha === false) {
    $("captcha-found").textContent = "Captcha solving isn't enabled on your account.";
    lockSolve(true);
    $("captcha-rescan").disabled = true;
    return;
  }
  try {
    rates = await captchaRates();
  } catch (e) {
    rates = null;
    if (e && e.status === 401) throw e;
  }
  await scan();
  await paintCaptcha();
  const state = await send({ type: "captcha-state" });
  if (state && state.task && state.task.status === "solving") watchCaptcha();
}
function watchCaptcha() {
  const mine = session;
  if (captchaTimer) return;
  captchaTimer = setInterval(async () => {
    if (mine !== session) {
      clearInterval(captchaTimer);
      captchaTimer = null;
      return;
    }
    let t = null;
    try {
      const s = await send({ type: "captcha-state" });
      t = s && s.task;
      if (t && t.status === "solving" && t.task_id) {
        const live = await captchaResult(t.task_id).catch(() => null);
        const token = live ? tokenFrom(live.solution) : null;
        if (token) {
          await send({ type: "captcha-adopt", token, note: null });
          const s2 = await send({ type: "captcha-state" });
          t = s2 && s2.task || t;
        } else if (live && (live.status === "failed" || live.error)) {
          await send({ type: "captcha-adopt", token: null, note: String(live.error || "The solve failed.") });
          const s2 = await send({ type: "captcha-state" });
          t = s2 && s2.task || t;
        }
      }
    } catch (e) {
      clearInterval(captchaTimer);
      captchaTimer = null;
      say(fail("captcha", e), "error", "captcha");
      return;
    }
    setTabDot("captcha", captchaIsStale(t) ? "" : dotFor(t && t.status));
    if (panel === "captcha") await paintCaptcha();
    if (!t || t.status !== "solving") {
      clearInterval(captchaTimer);
      captchaTimer = null;
    }
  }, 2500);
}
const CAPTCHA_RESULT_TTL_MS = 10 * 60 * 1e3;
function captchaIsStale(t) {
  if (!t) return false;
  if (t.status === "solving") {
    if (!t.deadline) return true;
    return Date.now() > Number(t.deadline) + 6e4;
  }
  const ended = Number(t.endedAt || t.deadline || 0);
  if (!ended) return true;
  return Date.now() - ended > CAPTCHA_RESULT_TTL_MS;
}
function lockSolve(locked) {
  const b = $("captcha-solve");
  if (!b) return;
  b.disabled = !!locked;
  if (locked) b.dataset.locked = "1";
  else delete b.dataset.locked;
}
async function currentOrigin() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url) return null;
    return new URL(tab.url).origin;
  } catch (e) {
    return null;
  }
}
function tokenFrom(solution) {
  if (!solution) return null;
  if (typeof solution === "string") return solution;
  return solution.gRecaptchaResponse || solution.token || solution.text || solution.answer || null;
}
function dotFor(status) {
  switch (status) {
    case "solving":
      return "waiting";
    case "filled":
    case "solved":
      return "done";
    case "failed":
    case "timeout":
      return "failed";
    default:
      return "";
  }
}
async function scan() {
  if (!rates) {
    try {
      rates = await captchaRates();
    } catch (e) {
      rates = null;
      if (e && e.status === 401) throw e;
    }
  }
  detection = null;
  $("captcha-cost").textContent = "";
  $("captcha-target").textContent = "";
  lockSolve(true);
  setIcon("");
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    $("captcha-found").textContent = "No page to check.";
    return;
  }
  let found;
  try {
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ["/captcha.js"] });
    found = await browser.tabs.sendMessage(tab.id, { type: "captcha-detect" });
  } catch (e) {
    $("captcha-found").textContent = "This browser doesn't allow add-ons on this page.";
    return;
  }
  if (!found || !found.found) {
    $("captcha-found").textContent = found && found.v3 ? "This page uses reCAPTCHA v3 \u2014 it runs invisibly, there is nothing to solve on demand." : "No captcha on this page.";
    return;
  }
  detection = { ...found, tabId: tab.id };
  $("captcha-found").textContent = found.label;
  $("captcha-target").textContent = found.host;
  const price = priceOf(found.type);
  $("captcha-cost").textContent = price || (rates ? "No price for this kind of captcha." : "Can't fetch the price right now \u2014 try again shortly, or press Scan again.");
  lockSolve(!price);
}
function priceOf(type) {
  if (!rates) return "";
  let m = rates[type];
  if (m && typeof m === "object") m = m.price_micro_usd ?? m.micro_usd ?? m.price;
  if (m === null || m === void 0 || m === "") return "";
  return "$" + (Number(m) / 1e6).toFixed(4) + " from your wallet";
}
function setIcon(state) {
  $("captcha-status-icon").className = "status" + (state ? " " + state : "");
}
async function paintCaptcha() {
  const res = await send({ type: "captcha-state" });
  const t = res && res.task;
  const box = $("captcha-token-box");
  setTabDot("captcha", captchaIsStale(t) ? "" : dotFor(t && t.status));
  if (!t || captchaIsStale(t)) {
    box.hidden = true;
    return;
  }
  if (t.origin) {
    const here = await currentOrigin();
    if (here !== t.origin) {
      box.hidden = true;
      return;
    }
  }
  const stranded = !!t.token && t.status === "solved";
  box.hidden = !stranded;
  if (stranded) $("captcha-token").value = t.token;
  switch (t.status) {
    case "solving":
      setIcon("waiting");
      $("captcha-found").textContent = "Solving " + (t.label || "captcha") + "\u2026";
      $("captcha-target").textContent = "You can close this window.";
      lockSolve(true);
      break;
    case "filled":
      setIcon("done");
      lockSolve(true);
      $("captcha-found").textContent = "Solved and filled in";
      $("captcha-target").textContent = t.callback ? "Submit the form." : "Submit the form \u2014 it may still look unsolved.";
      break;
    case "solved":
      setIcon("done");
      lockSolve(true);
      $("captcha-found").textContent = "Solved";
      $("captcha-target").textContent = t.note || "Copy the token and paste it yourself.";
      break;
    case "failed":
    case "timeout":
      setIcon("failed");
      $("captcha-found").textContent = t.status === "timeout" ? "Timed out" : "Solve failed";
      $("captcha-target").textContent = t.note || "";
      break;
  }
}
bind($("captcha-rescan"), async () => {
  await scan();
  await paintCaptcha();
});
bind($("captcha-solve"), async () => {
  if (!detection) return;
  setIcon("waiting");
  setTabDot("captcha", "waiting");
  const res = await send({ type: "start-captcha", tabId: detection.tabId, detection });
  refreshBalance();
  if (!res || !res.ok) {
    setIcon("failed");
    if (deadKey(res)) return;
    return say(res && res.error || "Couldn't start", "error", "captcha");
  }
  await paintCaptcha();
  watchCaptcha();
});
bind($("captcha-copy"), async () => {
  await copy($("captcha-token").value);
  say("Token copied.", "ok", "captcha");
});
async function loadAccounts() {
  await loadMarket();
  if (features.accounts_extension === false) $("accounts-disabled").hidden = false;
  const list = $("accounts");
  if (features.accounts === false) {
    list.replaceChildren();
    $("accounts-empty").hidden = true;
    $("accounts-disabled").textContent = "Ready-made accounts aren't on your plan \u2014 the Marketplace below is.";
    $("accounts-disabled").hidden = false;
    return;
  }
  let accounts;
  try {
    accounts = await listAccounts();
  } catch (e) {
    list.replaceChildren();
    $("accounts-empty").hidden = true;
    const p = el("p", "error", String(e.message || e));
    list.append(p);
    throw e;
  }
  list.replaceChildren();
  $("accounts-empty").hidden = accounts.length > 0;
  const needsYou = accounts.some((a) => a.status === "awaiting_code" || a.status === "delivered");
  const working = accounts.some((a) => a.status === "pending" || a.status === "processing");
  setTabDot("accounts", needsYou ? "done" : working ? "waiting" : "");
  for (const a of accounts) list.append(accountRow(a));
}
const FAILURE = {
  number_expired: "the number expired before anyone asked for a code",
  supplier_failed: "we couldn't complete it \u2014 you were refunded"
};
const STATUS_COPY = {
  pending: "queued",
  processing: "being set up",
  awaiting_code: "waiting for your code",
  delivered: "delivered",
  active: "active",
  released: "returned",
  cancelled: "cancelled",
  canceled: "cancelled",
  expired: "expired \u2014 buy another",
  failed: "failed"
};
const statusText = (v) => {
  const k = String(v == null ? "" : v).toLowerCase();
  return STATUS_COPY[k] || (k ? k.replace(/_/g, " ") : "in progress");
};
function accountRow(a) {
  const li = document.createElement("li");
  const main = el("div", "row-main");
  const title = [a.service, a.country_code].filter(Boolean).join(" \xB7 ");
  main.append(el("div", "row-title", title || "Account"));
  const sub = el("div", "row-sub", statusText(a.status));
  main.append(sub);
  const detail = copyable(
    el("span", "code"),
    () => detail.textContent,
    (ok) => ok && say("Copied.", "ok", "accounts")
  );
  main.append(detail);
  const actions = el("div", "row-actions");
  if (a.status === "awaiting_code") {
    li.append(el("span", "status waiting"));
    sub.className = "row-note";
    sub.textContent = "Enter the number where you're registering, then ask for the code.";
    actions.append(button("Number", async () => {
      const full = await accountShow(a.uuid);
      setCode(detail, full.phone_number || "");
      if (full.phone_number) {
        const ok = await copy(full.phone_number);
        if (ok) say("Number copied.", "ok", "accounts");
      }
    }));
    const codeScope = "account-code:" + a.uuid;
    actions.append(button("Send code", async () => {
      const res = await accountRequestCode(a.uuid, await intentKey(codeScope));
      await spendIntent(codeScope);
      if (res.login_code) {
        setCode(detail, res.login_code);
        await copy(res.login_code);
        say("Code copied.", "ok", "accounts");
      } else {
        say("Asked for the code.", null, "accounts");
      }
    }, "primary"));
  } else if (a.status === "delivered") {
    li.append(el("span", "status done"));
    if (features.accounts_extension === false) {
      sub.textContent = "delivered \u2014 opening it in the browser isn't enabled on your account";
    } else
      actions.append(button("Open", async () => {
        const res = await send({ type: "open-account", uuid: a.uuid });
        if (!res || !res.ok) {
          return say(res && res.needs_proxy ? "Needs a proxy in its own country first \u2014 add one in the Proxy tab." : res && res.error || "Failed to open", "error", "accounts");
        }
        const bits = [];
        if (res.login_code) bits.push("Code " + res.login_code);
        if (res.password) bits.push("Password " + res.password);
        setCode(detail, bits.join(" \xB7 "));
        say((res.seeded ? "Opened logged-in" : "Opened") + " via " + String(res.country || "").toUpperCase(), "ok", "accounts");
      }, "primary"));
  } else if (a.status === "refunded") {
    li.append(el("span", "status done"));
    sub.textContent = "refunded \u2014 the money is back on your balance";
  } else if (a.status === "failed") {
    li.append(el("span", "status failed"));
    sub.textContent = "failed" + (a.failure_reason ? " \xB7 " + (FAILURE[a.failure_reason] || "we couldn't complete it") : "");
  } else {
    li.append(el("span", "status waiting"));
    sub.textContent = a.next_step || statusText(a.status);
  }
  li.append(main, actions);
  return li;
}
async function loadMarket() {
  const list = $("market");
  list.replaceChildren();
  $("market-error").hidden = true;
  let data;
  try {
    data = await marketplaceOrders();
  } catch (e) {
    $("market-error").textContent = String(e.message || e);
    $("market-error").hidden = false;
    return;
  }
  $("market-empty").hidden = data.orders.length > 0;
  for (const o of data.orders) {
    const li = document.createElement("li");
    const main = el("div", "row-main");
    main.append(el("div", "row-title", o.name || o.sku || "Order"));
    const bits = [statusText(o.status)];
    if (o.quantity && Number(o.quantity) > 1) bits.push("\xD7" + o.quantity);
    if (o.attributes_display) bits.push(o.attributes_display);
    if (priceable(o.price_cents)) bits.push(money(o.price_cents));
    main.append(el("div", "row-sub", bits.join(" \xB7 ")));
    const goods = copyable(
      el("span", "code"),
      () => goods.textContent,
      (ok) => ok && say("Copied.", "ok", "accounts")
    );
    main.append(goods);
    li.append(main);
    if (o.status === "delivered") {
      const actions = el("div", "row-actions");
      actions.append(button("Reveal", async () => {
        const r = await marketplaceReveal(o.uuid);
        const d = r.delivery || {};
        const text = (d.items && d.items.length ? d.items.join("\n") : d.code) || (d.parsed ? JSON.stringify(d.parsed, null, 1) : "");
        setCode(goods, text || "Delivered, but there is nothing to display \u2014 contact us.");
        if (text) {
          const ok = await copy(text);
          say(ok ? "Revealed and copied." : "Revealed.", "ok", "accounts");
        } else {
          await copy("");
          say("Revealed, but empty \u2014 the clipboard was cleared.", "error", "accounts");
        }
      }));
      li.append(actions);
    }
    list.append(li);
  }
}
const LOADERS = {
  sms: loadSms,
  email: loadEmail,
  proxy: async () => {
    await loadProxy();
    await renderWebrtc();
  },
  captcha: loadCaptcha,
  accounts: loadAccounts
};
const REFRESHERS = {
  captcha: paintCaptcha,
  // The accounts panel loaded once and never again: an order that progressed
  // while you were away still read "awaiting code", a marketplace list that
  // failed once stayed failed for the life of the popup with no retry, and a
  // revealed password sat in the row waiting for whoever opened the panel next.
  accounts: loadAccounts,
  // Its watcher stops after a quiet spell; coming back must restart it, or
  // "Nothing running." becomes permanent for anything bought elsewhere.
  //
  // And repaint NOW. watchSms/watchEmail return immediately when their timer is
  // already running, so re-entering the tab used to change nothing on screen:
  // a code that landed while another panel was open left the row reading
  // "waiting" for up to another five seconds after the customer came back to
  // look at it. That wait is the whole reason the panel feels slow.
  sms: async () => {
    watchSms();
    await refreshSms().catch(() => {
    });
  },
  email: async () => {
    watchEmail();
    await refreshEmail().catch(() => {
    });
  }
};
for (const b of document.querySelectorAll(".tab")) {
  b.addEventListener("click", () => openTab(b.dataset.tab));
}
$("main").querySelector(".tabs").addEventListener("keydown", (e) => {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step && e.key !== "Home" && e.key !== "End") return;
  e.preventDefault();
  const tabs = [...document.querySelectorAll(".tab")].filter((t) => !t.hidden);
  const here = tabs.indexOf(document.activeElement);
  const at = here >= 0 ? here : tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (at + step + tabs.length) % tabs.length;
  const next = tabs[to];
  if (!next) return;
  openTab(next.dataset.tab);
  next.focus();
});
function buildPickers() {
  countryCb = createCombobox($("sms-country"), $("sms-country-list"), {
    onChange: (c) => onCountry(c).catch((e) => say(String(e.message || e), "error", "sms"))
  });
  serviceCb = createCombobox($("sms-service"), $("sms-service-list"), { onChange: onService });
  domainCb = createCombobox($("email-domain"), $("email-domain-list"), {
    onChange: (_v, item) => {
      chosenDomain = item || null;
      if (item) savePref("emailDomain", item.value);
      $("email-price").textContent = item ? money(item.price) : "";
      $("email-buy").disabled = !item || !priceable(item.price);
    }
  });
  proxyCountryCb = createCombobox($("proxy-country"), $("proxy-country-list"), {
    onChange: async (iso) => {
      if ($("master").getAttribute("aria-checked") !== "true") return;
      const res = await send({ type: "master-proxy-set", on: true, country: iso });
      if (res && res.ok) {
        paintMaster(res);
        say("Now leaving from " + String(res.country || "any").toUpperCase() + ".", "ok", "proxy");
      } else {
        if (deadKey(res)) return;
        say(res && res.error || "Couldn't move the exit.", "error", "proxy");
      }
    }
  });
  proxyGbCb = createCombobox($("proxy-gb"), $("proxy-gb-list"), {
    onChange: (_v, item) => {
      chosenGb = item || null;
      $("proxy-buy-price").textContent = item ? money(item.plan.total_cents) : "";
      $("proxy-buy").disabled = !item || !priceable(item.plan && item.plan.total_cents);
    }
  });
}
function adaptToBrowser() {
  const hasContainers = !!(globalThis.browser && browser.contextualIdentities);
  const block = $("container-block");
  if (block) block.hidden = !hasContainers;
}
async function boot() {
  const token = await getToken();
  if (!token) return screen("connect");
  await loadPrefs();
  const firstTab = PANELS.includes(prefs.tab) ? prefs.tab : "sms";
  screen("main");
  loaded.clear();
  const known = await cached("profile");
  if (known) {
    features = known.features || {};
    $("whoami").textContent = known.email || known.name || "signed in";
    const bal = await cached("balance");
    if (bal) $("balance").textContent = bal;
    openTab(firstTab);
  }
  try {
    const wallet2 = refreshBalance();
    const profile = await me();
    await remember("profile", { email: profile.email, name: profile.name, features: profile.features || {} });
    features = profile.features || {};
    $("whoami").textContent = profile.email || profile.name || "signed in";
    wallet2.catch(() => {
    });
  } catch (e) {
    if (e.status === 401) return disconnected(e);
    fail("startup", e);
    screen("connect");
    connectSay("Couldn't check your account \u2014 " + String(e.message || e));
    return;
  }
  checkSiteAccess();
  if (!known) openTab(firstTab);
  watchSms();
  offPanelTimer = setTimeout(watchOffPanel, 600);
}
let offPanelTimer = null;
async function checkSiteAccess() {
  const box = $("grant");
  if (!box) return;
  try {
    const ok = await browser.permissions.contains({ origins: ["<all_urls>"] });
    box.hidden = !!ok;
  } catch (e) {
    box.hidden = true;
  }
}
bind($("grant-btn"), async () => {
  let granted = false;
  try {
    granted = await browser.permissions.request({ origins: ["<all_urls>"] });
  } catch (e) {
    return say("This browser wouldn't show the permission prompt \u2014 turn on site access in about:addons.", "error", panel);
  }
  if (!granted) {
    return say("Left off. The page buttons and the proxy stay unavailable until it is on.", "error", panel);
  }
  $("grant").hidden = true;
  say("Site access is on. Reload any open tab to see the buttons.", "ok", panel);
});
async function watchOffPanel() {
  if (features.accounts !== false) {
    try {
      const accounts = await listAccounts();
      const needsYou = accounts.some((a) => a.status === "awaiting_code" || a.status === "delivered");
      const working = accounts.some((a) => a.status === "pending" || a.status === "processing");
      setTabDot("accounts", needsYou ? "done" : working ? "waiting" : "");
    } catch (e) {
    }
  }
  watchEmail();
  try {
    const st = await send({ type: "captcha-state" });
    if (st && st.task && !captchaIsStale(st.task)) {
      setTabDot("captcha", dotFor(st.task.status));
      if (st.task.status === "solving") watchCaptcha();
    }
  } catch (e) {
  }
}
bind($("topup"), async () => {
  await browser.tabs.create({ url: CABINET_URL + "/account/billing" });
  window.close();
});
window.addEventListener("error", (e) => fail("uncaught", e.error || e.message));
window.addEventListener("unhandledrejection", (e) => fail("promise", e.reason));
function fitPopupHeight() {
  const h = window.innerHeight;
  document.body.style.height = h >= 240 && h < 580 ? h + "px" : "";
}
window.addEventListener("resize", fitPopupHeight);
buildPickers();
adaptToBrowser();
fitPopupHeight();
boot();
