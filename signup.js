var browser = globalThis.browser || globalThis.chrome;
var EMAIL_HOST_ID = "__eveses_email_host_" + (globalThis.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0].toString(36) : Math.random().toString(36).slice(2));
var emailField = null;
var emailPoll = null;
var emailOrder = null;
var menuOpen = false;
var SITE_ACCOUNTS = [
  [/(^|\.)(twitter|x)\.com$/, "Twitter"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)telegram\.org$/, "Telegram"],
  [/(^|\.)twitch\.tv$/, "Twitch"],
  [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)discord\.com$/, "Discord"],
  [/(^|\.)reddit\.com$/, "Reddit"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)vk\.com$/, "\u0412\u041A\u043E\u043D\u0442\u0430\u043A\u0442\u0435"],
  [/(^|\.)ok\.ru$/, "\u041E\u0434\u043D\u043E\u043A\u043B\u0430\u0441\u0441\u043D\u0438\u043A\u0438"],
  [/accounts\.google\.com$|(^|\.)gmail\.com$/, "Gmail"]
];
function siteKeyword() {
  const host = location.hostname.toLowerCase();
  const hit = SITE_ACCOUNTS.find(([re]) => re.test(host));
  return hit ? hit[1] : null;
}
function looksLikeSignup() {
  return /sign[-_]?up|regist|register|join|create[-_]?account/i.test(location.pathname + location.search) || !!findSignupEmail();
}
function nearestBlock(el) {
  let node = el;
  for (let i = 0; i < 6 && node && node.parentElement; i++) {
    node = node.parentElement;
    const inputs = node.querySelectorAll("input");
    if (inputs.length >= 2) return node;
  }
  return node || document.body;
}
function evShown(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 40 && r.height > 10 && getComputedStyle(el).visibility !== "hidden";
}
function findSignupEmail() {
  const inputs = [...document.querySelectorAll("input")].filter((el) => {
    const t = (el.type || "").toLowerCase();
    if (t === "hidden" || el.disabled || el.readOnly) return false;
    const hay = ((el.name || "") + " " + (el.id || "") + " " + (el.placeholder || "") + " " + (el.getAttribute("autocomplete") || "")).toLowerCase();
    return (t === "email" || /e-?mail/.test(hay)) && evShown(el);
  });
  if (!inputs.length) return null;
  for (const input of inputs) {
    const scope = input.closest("form") || input.closest("[class*=signup i], [class*=register i], [id*=signup i], [id*=register i]") || nearestBlock(input);
    const text = (scope && scope.innerText || "").slice(0, 2e3).toLowerCase();
    const passwords = scope ? scope.querySelectorAll("input[type=password]") : [];
    const newPassword = [...passwords].some((p) => /new|confirm|repeat|again/i.test((p.name || "") + (p.id || "") + (p.placeholder || "")) || (p.getAttribute("autocomplete") || "").includes("new-password"));
    const wording = /sign\s?up|signup|register|registration|create (an )?account|join|get started|створити|реєстр|регистр/i.test(text);
    const loginOnly = /sign\s?in|log\s?in|forgot your password|увійти|войти/i.test(text);
    if (loginOnly && !newPassword && passwords.length <= 1) continue;
    if (newPassword || passwords.length > 1 || wording) return input;
  }
  return null;
}
function removeEmailButton() {
  const old = document.getElementById(EMAIL_HOST_ID);
  if (old) old.remove();
  if (emailPoll) {
    clearInterval(emailPoll);
    emailPoll = null;
  }
}
function placeEmail(host) {
  if (!emailField || !host.isConnected) return;
  const r = emailField.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const others = [];
  for (const n of document.querySelectorAll("input, select, textarea, button, a[href]")) {
    if (host.contains(n)) continue;
    const b = n.getBoundingClientRect();
    if (b.width > 0 && b.height > 0) others.push({ b, own: n === emailField });
  }
  let best = null;
  for (const mode of ["full", "short", "icon"]) {
    if (host.__evesesFit) host.__evesesFit(mode);
    const own = host.getBoundingClientRect();
    const w = own.width || 190;
    const h = own.height || 26;
    best = bestSpot(r, w, h, vw, others);
    if (best && best.cost === 0) break;
  }
  if (!best) best = { top: r.top, left: Math.max(0, r.left) };
  host.style.top = Math.max(0, window.scrollY + best.top) + "px";
  host.style.left = Math.max(0, window.scrollX + best.left) + "px";
}
function bestSpot(r, w, h, vw, others) {
  const candidates = [
    { top: r.top + (r.height - h) / 2, left: r.right + 6 },
    // beside
    { top: r.top + (r.height - h) / 2, left: r.left - w - 6 },
    // beside, the other way
    { top: r.top - h - 4, left: r.left },
    // above, left-aligned
    { top: r.top - h - 4, left: r.right - w },
    // above, right-aligned
    // Inside the field only when there is still room to read what is being
    // typed. On a two-column grid with a 240px field, the full-length label
    // left 40px clear and hid the address — the original password collision,
    // moved one box over. The label shortens itself first (see __evesesFit),
    // so by here `w` is already the small one where it matters.
    ...r.width >= w + 90 ? [{ top: r.top + (r.height - h) / 2, left: r.right - w - 4 }] : [],
    { top: r.bottom + 4, left: r.right - w },
    // below, right-aligned
    { top: r.bottom + 4, left: r.left }
    // below — the password's usual seat
  ];
  const overlap = (t, l) => {
    let sum = 0;
    for (const o of others) {
      const b = o.b;
      const x = Math.min(l + w, b.right) - Math.max(l, b.left);
      const y = Math.min(t + h, b.bottom) - Math.max(t, b.top);
      if (x > 0 && y > 0) sum += x * y * (o.own ? 0.35 : 1);
    }
    return sum;
  };
  let best = null;
  for (const c of candidates) {
    if (c.left < 0 || c.left + w > vw || c.top < 0) continue;
    const cost = overlap(c.top, c.left);
    if (cost === 0) return { top: c.top, left: c.left, cost: 0 };
    if (!best || cost < best.cost) best = { top: c.top, left: c.left, cost };
  }
  return best;
}
function renderEmailButton() {
  const existing = document.getElementById(EMAIL_HOST_ID);
  if (menuOpen || emailPoll || emailOrder) {
    if (existing) placeEmail(existing);
    return;
  }
  const field = findSignupEmail();
  if (!field) return removeEmailButton();
  if (existing && existing.isConnected && field === emailField) {
    placeEmail(existing);
    return;
  }
  removeEmailButton();
  emailField = field;
  const host = document.createElement("div");
  host.id = EMAIL_HOST_ID;
  host.style.cssText = "position:absolute;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    .b {
      all: initial;
      display: inline-flex; align-items: center; gap: 7px;
      font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #0b0714; color: #22d3ee;
      border: 1px solid #2a2140; border-radius: 7px;
      padding: 6px 10px; cursor: pointer;
      box-shadow: 0 2px 10px rgba(0,0,0,.35);
    }
    .b[disabled] { cursor: default; opacity: .75; }
    .b:focus-visible { outline: 2px solid #22d3ee; outline-offset: 2px; }
    .row:focus-visible, .alt:focus-visible { outline: 2px solid #22d3ee; outline-offset: -2px; }
    .b .sub { color: #a39fba; font-weight: 500; }
    /* The brand's period: a cyan circle, the same one that ends the
       wordmark. One mark across the popup and both in-page buttons, so a
       customer can tell at a glance this came from us and not from the site. */
    .mark {
      width: 8px; height: 8px; flex: 0 0 auto;
      border-radius: 50%;
      background: #22d3ee;
    }
    /* No status yet: no empty 11px box widening the gap after the mark. */
    .s:not(.spin):not(.tick):not(.fail) { display: none; }
    .b.err { color: #fb7185; }
    .b { max-width: min(360px, 92vw); box-sizing: border-box; }
    .b > span:not(.mark):not(.s) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

    /* Anchored to the button and taken OUT of flow. In flow, the menu made the
       host taller, and since the host is absolutely positioned in the page,
       the page itself grew to hold it \u2014 a site with no scrollbar got one, to
       make room for our dropdown. Out of flow, the host stays button-sized. */
    .wrap { position: relative; display: inline-block; }
    .menu {
      position: absolute; top: calc(100% + 5px); left: 0;
      max-height: 240px; overflow: auto;
      background: #0b0714; border: 1px solid #2a2140; border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0,0,0,.45); min-width: 240px;
    }
    /* A field low on the page put the list below the fold, and the rows a
       customer was reaching for were simply off screen \u2014 which is what
       "the domains appear and disappear" actually was. */
    .menu.up { top: auto; bottom: calc(100% + 5px); }
    .row {
      all: initial; display: flex; width: 100%; box-sizing: border-box;
      justify-content: space-between; gap: 12px; cursor: pointer;
      font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      color: #ece9f5; padding: 8px 11px;
    }
    .row:hover { background: #1b1429; }
    .row .r { color: #a39fba; font-variant-numeric: tabular-nums; }
    .row.low .r { color: #f5a524; }
    .note { color: #a39fba; font: 500 11px/1.4 -apple-system, sans-serif; padding: 8px 11px; }
    .alt {
      all: initial; display: block; margin-top: 5px; cursor: pointer;
      font: 500 11px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      color: #a39fba; background: #0b0714;
      border: 1px solid #2a2140; border-radius: 7px; padding: 6px 10px;
      box-shadow: 0 2px 10px rgba(0,0,0,.35);
    }
    .alt:hover { color: #22d3ee; }
    .code {
      font: 700 13px/1.2 ui-monospace, Menlo, Consolas, monospace;
      color: #22d3ee; letter-spacing: .06em;
    }
    .s { width: 11px; height: 11px; position: relative; flex: 0 0 auto; }
    .s.spin::before {
      content: ""; position: absolute; inset: 0;
      border: 2px solid #2a2140; border-top-color: #22d3ee; border-radius: 50%;
      animation: r .7s linear infinite;
    }
    @keyframes r { to { transform: rotate(360deg); } }
    .s.tick::after {
      content: ""; position: absolute; left: 3px; top: 0;
      width: 4px; height: 8px; border: solid #22d3ee; border-width: 0 2px 2px 0;
      transform: rotate(45deg);
    }
    .s.fail::after { content: "\u2715"; color: #fb7185; font: 700 11px/11px sans-serif; }
    @media (prefers-reduced-motion: reduce) { .s.spin::before { animation: none; } }
  `;
  const wrap = document.createElement("div");
  wrap.className = "wrap";
  const btn = document.createElement("button");
  btn.className = "b";
  const mark = document.createElement("span");
  mark.className = "mark";
  const icon = document.createElement("span");
  icon.className = "s";
  const label = document.createElement("span");
  label.textContent = "Get email from Eveses";
  host.__evesesFit = (mode) => {
    if (label.dataset.state) return;
    btn.title = "Get email from Eveses";
    btn.setAttribute("aria-label", "Get email from Eveses");
    label.textContent = mode === "icon" ? "" : mode === "short" ? "Eveses" : "Get email from Eveses";
    label.hidden = mode === "icon";
  };
  const sub = document.createElement("span");
  sub.className = "sub";
  btn.append(mark, icon, label, sub);
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.hidden = true;
  wrap.append(btn, menu);
  root.append(style, wrap);
  const setState = (state, text, extra) => {
    label.dataset.state = state === "idle" ? "" : state;
    icon.className = "s" + (state === "busy" ? " spin" : state === "done" ? " tick" : state === "failed" ? " fail" : "");
    label.textContent = text;
    sub.textContent = extra || "";
    btn.disabled = state === "busy";
    btn.classList.toggle("err", state === "failed");
    if (state === "failed") btn.title = text;
  };
  btn.addEventListener("click", async (e) => {
    if (!e.isTrusted) return;
    if (!menu.hidden) {
      menu.hidden = true;
      menuOpen = false;
      return;
    }
    menuOpen = true;
    setState("busy", "Loading domains\u2026");
    let res = null;
    try {
      res = await browser.runtime.sendMessage({ type: "inpage-domains" });
    } catch (err) {
      menuOpen = false;
      return setState("failed", "Add-on unavailable");
    }
    if (!res || !res.ok) {
      menuOpen = false;
      return setState("failed", res && res.error || "Couldn't load domains");
    }
    buildMenu(res.domains || []);
    setState("idle", "Get email from Eveses");
    menu.hidden = false;
    openMenuWhereItFits();
  });
  function openMenuWhereItFits() {
    const vh = document.documentElement.clientHeight;
    const anchor = btn.getBoundingClientRect();
    const below = vh - anchor.bottom - 10;
    const above = anchor.top - 10;
    const up = below < 160 && above > below;
    menu.classList.toggle("up", up);
    menu.style.maxHeight = Math.max(120, Math.min(240, up ? above : below)) + "px";
  }
  function buildMenu(domains) {
    menu.replaceChildren();
    if (!domains.length) {
      const n = document.createElement("div");
      n.className = "note";
      n.textContent = "No inboxes available right now.";
      menu.append(n);
      return;
    }
    for (const d of domains) {
      const row = document.createElement("button");
      const left = document.createElement("span");
      const right = document.createElement("span");
      right.className = "r";
      left.textContent = d.domain;
      const price = "$" + (Number(d.price_cents || 0) / 100).toFixed(2);
      const left_n = Number(d.available);
      right.textContent = Number.isFinite(left_n) && left_n <= 25 ? price + " \xB7 " + left_n + " left" : price;
      row.className = "row" + (Number.isFinite(left_n) && left_n <= 25 ? " low" : "");
      row.append(left, right);
      row.addEventListener("click", (e) => {
        if (e.isTrusted) rent(d.domain);
      });
      menu.append(row);
    }
  }
  async function rent(domain) {
    menu.hidden = true;
    menuOpen = false;
    setState("busy", "Renting " + domain + "\u2026");
    let res = null;
    try {
      res = await browser.runtime.sendMessage({ type: "inpage-buy-email", domain });
    } catch (err) {
      return setState("failed", "Add-on unavailable");
    }
    if (!res || !res.ok || !res.address) {
      return setState("failed", res && res.error || "Couldn't rent an inbox");
    }
    emailOrder = res.uuid || null;
    fillField(res.address);
    setState("done", res.address, "waiting for mail");
    watchMail(setState);
  }
  function fillField(address) {
    if (!emailField || !emailField.isConnected) {
      emailField = findSignupEmail();
      if (!emailField) return;
    }
    const proto = Object.getPrototypeOf(emailField);
    const setter = Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(emailField, address);
    else emailField.value = address;
    emailField.dispatchEvent(new Event("input", { bubbles: true }));
    emailField.dispatchEvent(new Event("change", { bubbles: true }));
    emailField.focus();
  }
  offerReadyMadeAccount(wrap);
  document.body.appendChild(host);
  placeEmail(host);
  window.addEventListener("scroll", () => placeEmail(host), { passive: true });
  window.addEventListener("resize", () => placeEmail(host), { passive: true });
}
async function offerReadyMadeAccount(wrap) {
  const keyword = siteKeyword();
  if (!keyword || !looksLikeSignup()) return;
  let res = null;
  try {
    res = await browser.runtime.sendMessage({ type: "inpage-accounts", keyword });
  } catch (e) {
    return;
  }
  if (!res || !res.ok || !(res.matches || []).length) return;
  if (!wrap.isConnected) return;
  const best = res.matches[0];
  const row = document.createElement("button");
  row.className = "alt";
  const money = (c, cur) => (c / 100).toFixed(2) + " " + (cur || "USD");
  row.textContent = "Or skip signing up \u2014 " + keyword + " accounts from " + money(best.price_cents, best.currency);
  row.addEventListener("click", (e) => {
    if (!e.isTrusted) return;
    window.open(
      (res.cabinet || "https://eveses.com") + "/account/marketplace?search=" + encodeURIComponent(keyword),
      "_blank",
      "noopener"
    );
  });
  wrap.append(row);
}
function watchMail(setState) {
  if (emailPoll) clearInterval(emailPoll);
  let quiet = 0;
  emailPoll = setInterval(async () => {
    if (!emailOrder || ++quiet > 60) {
      clearInterval(emailPoll);
      emailPoll = null;
      return;
    }
    let res = null;
    try {
      res = await browser.runtime.sendMessage({ type: "inpage-mail", uuid: emailOrder });
    } catch (e) {
      clearInterval(emailPoll);
      emailPoll = null;
      return;
    }
    const m = res && res.ok && (res.messages || [])[0];
    if (!m) return;
    clearInterval(emailPoll);
    emailPoll = null;
    const code = m.otp || m.code || null;
    setState("done", code ? "Code " + code : "Mail arrived", code ? "copied" : "");
    if (code) {
      try {
        await navigator.clipboard.writeText(String(code));
      } catch (e) {
      }
    }
  }, 5e3);
}
if (!window.__evesesEmailReady) {
  window.__evesesEmailReady = true;
  const offer = () => {
    try {
      renderEmailButton();
    } catch (e) {
    }
  };
  if (document.readyState === "complete") setTimeout(offer, 800);
  else window.addEventListener("load", () => setTimeout(offer, 800), { once: true });
  let seen = 0;
  const watcher = new MutationObserver(() => {
    if (++seen > 60) return watcher.disconnect();
    clearTimeout(window.__evesesEmailTimer);
    window.__evesesEmailTimer = setTimeout(offer, 900);
  });
  try {
    watcher.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {
  }
}
