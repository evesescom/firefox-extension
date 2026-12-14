var browser = globalThis.browser || globalThis.chrome;
var PROVIDERS = {
  recaptcha_v2: {
    type: "RecaptchaV2TaskProxyless",
    label: "reCAPTCHA v2",
    responseFields: ["g-recaptcha-response"]
  },
  hcaptcha: {
    type: "HCaptchaTaskProxyless",
    label: "hCaptcha",
    // hCaptcha's own script fills BOTH names in its drop-in-replacement mode;
    // pages migrated from reCAPTCHA read the second one.
    responseFields: ["h-captcha-response", "g-recaptcha-response"]
  },
  turnstile: {
    type: "TurnstileTaskProxyless",
    label: "Cloudflare Turnstile",
    responseFields: ["cf-turnstile-response"]
  }
};
function rendered(el) {
  if (!el || !el.getBoundingClientRect) return false;
  if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") return false;
  const r = el.getBoundingClientRect();
  return r.width > 20 && r.height > 20;
}
function looksLikeV3() {
  if (document.querySelector(".grecaptcha-badge")) {
    return !document.querySelector(".g-recaptcha[data-sitekey], .g-recaptcha[data-size]");
  }
  return false;
}
function pick(selector, read) {
  const found = [];
  for (const el of document.querySelectorAll(selector)) {
    const hit = read(el);
    if (hit && hit.sitekey) found.push({ el, ...hit });
  }
  if (!found.length) return null;
  const score = (h) => (h.el.closest("form") ? 2 : 0) + (rendered(h.el) ? 1 : 0);
  found.sort((a, b) => score(b) - score(a));
  return found[0];
}
function detectRecaptchaV2() {
  const box = pick(".g-recaptcha[data-sitekey], [data-sitekey][class*='recaptcha']", (el) => {
    const key = el.getAttribute("data-sitekey");
    const invisible = el.getAttribute("data-size") === "invisible";
    return key && (invisible || rendered(el)) ? { sitekey: key, invisible } : null;
  });
  if (box) return box;
  if (looksLikeV3()) return null;
  const frame = document.querySelector("iframe[src*='recaptcha/api2/anchor']");
  if (frame && rendered(frame)) {
    const src = frame.getAttribute("src") || "";
    const m = src.match(/[?&]k=([^&]+)/);
    if (m) {
      return {
        el: frame,
        sitekey: decodeURIComponent(m[1]),
        invisible: /[?&]size=invisible/.test(src)
      };
    }
  }
  return null;
}
function detectHcaptcha() {
  const box = pick(".h-captcha[data-sitekey]", (el) => {
    const key = el.getAttribute("data-sitekey");
    const invisible = el.getAttribute("data-size") === "invisible";
    return key && (invisible || rendered(el)) ? { sitekey: key, invisible } : null;
  });
  if (box) return box;
  const frame = document.querySelector("iframe[src*='hcaptcha.com/captcha']");
  if (frame && rendered(frame)) {
    const m = (frame.getAttribute("src") || "").match(/[?&]sitekey=([^&]+)/);
    if (m) return { el: frame, sitekey: decodeURIComponent(m[1]), invisible: false };
  }
  return null;
}
function detectTurnstile() {
  return pick(".cf-turnstile[data-sitekey], [data-sitekey][class*='turnstile']", (el) => {
    const key = el.getAttribute("data-sitekey");
    return key && rendered(el) ? { sitekey: key, invisible: false } : null;
  });
}
var DETECTORS = [
  ["recaptcha_v2", detectRecaptchaV2],
  ["hcaptcha", detectHcaptcha],
  ["turnstile", detectTurnstile]
];
var lastWidget = null;
function detect() {
  const hits = [];
  for (const [kind, fn] of DETECTORS) {
    let hit = null;
    try {
      hit = fn();
    } catch (e) {
      hit = null;
    }
    if (hit) hits.push({ kind, ...hit });
  }
  if (!hits.length) {
    lastWidget = null;
    return { found: false, v3: looksLikeV3() };
  }
  const best = hits.find((h) => h.el.closest("form")) || hits[0];
  lastWidget = best.el;
  const p = PROVIDERS[best.kind];
  return {
    found: true,
    kind: best.kind,
    type: p.type,
    label: p.label,
    sitekey: best.sitekey,
    invisible: !!best.invisible,
    pageurl: window.location.href,
    // Shown before spending, so the customer can see WHAT is being solved and
    // not just what it costs.
    host: window.location.host
  };
}
function inject(kind, token) {
  const p = PROVIDERS[kind];
  if (!p) return { ok: false, error: "Unknown captcha kind" };
  const put = (field, value) => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) setter.set.call(field, value);
    else field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const scope = lastWidget && lastWidget.closest && lastWidget.closest("form") || document;
  let wrote = 0;
  for (const name of p.responseFields) {
    const mine = scope.querySelectorAll('[name="' + name + '"]');
    const fields = mine.length ? mine : document.getElementsByName(name);
    if (fields.length) {
      for (const f of fields) {
        put(f, token);
        wrote++;
      }
      continue;
    }
    let anchor = lastWidget;
    if (!anchor) {
      const again = detect();
      anchor = again.found ? lastWidget : null;
    }
    const form = anchor && anchor.closest("form") || null;
    if (!form) continue;
    const ta = document.createElement("textarea");
    ta.name = name;
    ta.style.display = "none";
    ta.value = token;
    form.appendChild(ta);
    wrote++;
  }
  const callback = callPage(kind, token);
  return { ok: wrote > 0, fields: wrote, callback };
}
function callPage(kind, token) {
  const marker = "data-eveses-ack";
  try {
    const script = document.createElement("script");
    script.setAttribute("data-eveses", "1");
    script.setAttribute("data-token", token);
    script.setAttribute("data-kind", kind);
    script.textContent = `(function(){
      var s = document.currentScript;
      var token = s.getAttribute('data-token');
      var kind = s.getAttribute('data-kind');
      var acked = 'none';
      try {
        // Shim getResponse so gate-on-getResponse forms accept the token.
        var apis = {recaptcha_v2: 'grecaptcha', hcaptcha: 'hcaptcha', turnstile: 'turnstile'};
        var api = window[apis[kind]];
        if (api && typeof api.getResponse === 'function') {
          api.getResponse = function () { return token; };
          acked = 'shim';
        }
        // The widget's own callback, taken from the widget we detected.
        var el = document.querySelector('.g-recaptcha[data-callback], .h-captcha[data-callback], .cf-turnstile[data-callback]');
        var name = el && el.getAttribute('data-callback');
        if (name && typeof window[name] === 'function') {
          window[name](token);
          acked = 'callback';
        }
      } catch (e) {}
      s.setAttribute('${marker}', acked);
    })();`;
    (document.head || document.documentElement).appendChild(script);
    const ack = script.getAttribute(marker);
    script.remove();
    return ack === "callback";
  } catch (e) {
    return false;
  }
}
var RANDOM_SUFFIX = "_" + (globalThis.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0].toString(36) : Math.random().toString(36).slice(2));
var HOST_ID = "__eveses_solve_host" + RANDOM_SUFFIX;
var OVERLAY_ID = "__eveses_solve_overlay" + RANDOM_SUFFIX;
var btnState = "idle";
var btnPoll = null;
var btnHost = null;
var btnWidget = null;
var btnAnchored = false;
var btnSizeWatch = null;
var activeTaskId = null;
function showOverlay() {
  hideOverlay();
  if (!lastWidget) return;
  const r = anchorRect();
  if (!r) return;
  const host = document.createElement("div");
  host.id = OVERLAY_ID;
  host.style.cssText = "position:absolute;z-index:2147483645;pointer-events:none;";
  host.style.top = window.scrollY + r.top + "px";
  host.style.left = window.scrollX + r.left + "px";
  host.style.width = r.width + "px";
  host.style.height = r.height + "px";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    .o {
      all: initial; display: flex; align-items: center; justify-content: center;
      gap: 9px; width: 100%; height: 100%; box-sizing: border-box;
      background: rgba(11,7,20,.85); border-radius: 6px;
      font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      color: #22d3ee;
    }
    .sp { width: 15px; height: 15px; position: relative; }
    .sp::before {
      content: ""; position: absolute; inset: 0;
      border: 2px solid #2a2140; border-top-color: #22d3ee; border-radius: 50%;
      animation: r .7s linear infinite;
    }
    @keyframes r { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .sp::before { animation: none; } }
  `;
  const box = document.createElement("div");
  box.className = "o";
  const sp = document.createElement("span");
  sp.className = "sp";
  const txt = document.createElement("span");
  txt.textContent = "Solving\u2026";
  box.append(sp, txt);
  root.append(style, box);
  document.body.appendChild(host);
}
function hideOverlay() {
  const old = document.getElementById(OVERLAY_ID);
  if (old) old.remove();
}
function priceLabel(micro) {
  if (micro === null || micro === void 0 || micro === "") return "";
  return "$" + (Number(micro) / 1e6).toFixed(4);
}
function removeButton() {
  const old = document.getElementById(HOST_ID);
  if (old) old.remove();
  btnHost = null;
  btnWidget = null;
  if (btnSizeWatch) {
    btnSizeWatch.disconnect();
    btnSizeWatch = null;
  }
  if (btnPoll) {
    clearInterval(btnPoll);
    btnPoll = null;
  }
}
function renderButton(found, price) {
  if (!found || !found.found || !lastWidget) {
    removeButton();
    return;
  }
  if (btnPoll) {
    if (btnHost && btnHost.isConnected) place(btnHost);
    return;
  }
  if (btnHost && btnHost.isConnected && btnWidget === lastWidget) {
    place(btnHost);
    return;
  }
  removeButton();
  const host = document.createElement("div");
  host.id = HOST_ID;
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
      padding: 7px 11px; cursor: pointer;
      box-shadow: 0 2px 10px rgba(0,0,0,.35);
    }
    .b[disabled] { cursor: default; opacity: .75; }
    /* all: initial resets outline to none, so without this the button is
       keyboard-reachable and completely invisible when focused. */
    .b:focus-visible { outline: 2px solid #22d3ee; outline-offset: 2px; }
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

    .s { width: 11px; height: 11px; flex: 0 0 auto; position: relative; }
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
  const btn = document.createElement("button");
  btn.className = "b";
  const mark = document.createElement("span");
  mark.className = "mark";
  const icon = document.createElement("span");
  icon.className = "s";
  const text = document.createElement("span");
  const sub = document.createElement("span");
  sub.className = "sub";
  btn.append(mark, icon, text, sub);
  root.append(style, btn);
  const paint = (state, note) => {
    btnState = state;
    icon.className = "s" + (state === "solving" ? " spin" : state === "done" ? " tick" : state === "failed" ? " fail" : "");
    text.textContent = state === "solving" ? "Solving\u2026" : state === "done" ? "Solved" : state === "failed" ? note || "Solve failed" : "Solve with Eveses";
    sub.textContent = state === "idle" && price ? price : "";
    btn.disabled = state === "solving" || state === "done";
    btn.classList.toggle("err", state === "failed");
    btn.title = state === "failed" ? text.textContent : "";
  };
  paint("idle");
  btn.addEventListener("click", async (e) => {
    if (!e.isTrusted || btnState !== "idle") return;
    paint("solving");
    showOverlay();
    let res = null;
    try {
      res = await browser.runtime.sendMessage({ type: "inpage-solve", detection: found });
    } catch (err) {
      hideOverlay();
      return paint("failed", "Add-on unavailable");
    }
    if (!res || !res.ok) {
      hideOverlay();
      return paint("failed", res && res.error || "Couldn't start");
    }
    activeTaskId = res.task && res.task.task_id || null;
    watchButton(paint);
  });
  document.body.appendChild(host);
  btnHost = host;
  btnWidget = lastWidget;
  place(host);
  if (typeof ResizeObserver === "function") {
    if (btnSizeWatch) btnSizeWatch.disconnect();
    btnSizeWatch = new ResizeObserver(() => {
      if (btnHost && btnHost.isConnected) place(btnHost);
    });
    try {
      btnSizeWatch.observe(lastWidget);
    } catch (e) {
    }
  }
  if (!btnAnchored) {
    btnAnchored = true;
    const follow = () => {
      if (btnHost && btnHost.isConnected) place(btnHost);
    };
    document.addEventListener("scroll", follow, { passive: true, capture: true });
    window.addEventListener("resize", follow, { passive: true });
  }
}
function visibleRect(el, r) {
  let box = { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
  let n = el.parentElement;
  while (n && n !== document.body && n !== document.documentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll|hidden)/.test(cs.overflowY + " " + cs.overflowX)) {
      const c = n.getBoundingClientRect();
      box = {
        top: Math.max(box.top, c.top),
        left: Math.max(box.left, c.left),
        right: Math.min(box.right, c.right),
        bottom: Math.min(box.bottom, c.bottom)
      };
      if (box.right <= box.left || box.bottom <= box.top) return null;
    }
    n = n.parentElement;
  }
  return box;
}
function place(host) {
  if (!lastWidget || !host.isConnected) return;
  const r = anchorRect();
  if (!r) return;
  const vis = visibleRect(lastWidget, r);
  if (!vis) {
    host.style.display = "none";
    return;
  }
  host.style.display = "";
  const own = host.getBoundingClientRect();
  const w = own.width || 150;
  const h = own.height || 30;
  const fitsInside = r.width >= w + 12 && r.height >= h + 8;
  const left = fitsInside ? r.right - w - 6 : r.right - w;
  const top = fitsInside ? r.bottom - h - 6 : r.top + Math.max(0, (r.height - h) / 2);
  if (vis.bottom - vis.top < h || vis.right - vis.left < w) {
    host.style.display = "none";
    return;
  }
  const fitTop = Math.min(Math.max(top, vis.top), vis.bottom - h);
  const fitLeft = Math.min(Math.max(left, vis.left), vis.right - w);
  host.style.top = Math.max(0, window.scrollY + fitTop) + "px";
  host.style.left = Math.max(0, window.scrollX + fitLeft) + "px";
}
function anchorRect() {
  const own = lastWidget.getBoundingClientRect();
  if (own.width > 40 && own.height > 20) return own;
  const frame = lastWidget.querySelector ? lastWidget.querySelector("iframe") : null;
  if (frame) {
    const fr = frame.getBoundingClientRect();
    if (fr.width > 40 && fr.height > 20) return fr;
  }
  const near = document.querySelector("iframe[src*='recaptcha/api2/anchor'], iframe[src*='hcaptcha'], iframe[src*='challenges.cloudflare.com']");
  if (near) {
    const nr = near.getBoundingClientRect();
    if (nr.width > 40 && nr.height > 20) return nr;
  }
  return own.width || own.height ? own : null;
}
function watchButton(paint) {
  if (btnPoll) clearInterval(btnPoll);
  const stop = (state, note) => {
    clearInterval(btnPoll);
    btnPoll = null;
    activeTaskId = null;
    hideOverlay();
    paint(state, note);
  };
  btnPoll = setInterval(async () => {
    let s = null;
    try {
      s = await browser.runtime.sendMessage({ type: "inpage-state" });
    } catch (e) {
      return stop("failed", "Add-on unavailable");
    }
    const t = s && s.task;
    const ov = document.getElementById(OVERLAY_ID);
    if (ov && lastWidget) {
      const r = anchorRect();
      if (r) {
        ov.style.top = window.scrollY + r.top + "px";
        ov.style.left = window.scrollX + r.left + "px";
        ov.style.width = r.width + "px";
        ov.style.height = r.height + "px";
      }
    }
    if (!t) return;
    if (activeTaskId !== null && t.task_id !== void 0 && t.task_id !== activeTaskId) return;
    if (t.status === "solving") return;
    if (t.status === "filled" || t.status === "solved") stop("done");
    else stop("failed", t.status === "timeout" ? "Timed out" : "Solve failed");
  }, 2500);
}
async function offerButton() {
  if (btnState === "solving" || activeTaskId !== null) return;
  const found = detect();
  if (!found.found) return removeButton();
  if (btnHost && btnHost.isConnected && btnWidget === lastWidget) {
    place(btnHost);
    return;
  }
  let price = "";
  try {
    const r = await browser.runtime.sendMessage({ type: "inpage-price", captchaType: found.type });
    price = r && r.ok ? priceLabel(r.price_micro_usd) : "";
  } catch (e) {
  }
  renderButton(found, price);
}
if (!window.__evesesCaptchaReady) {
  window.__evesesCaptchaReady = true;
  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;
    if (msg.type === "captcha-detect") {
      sendResponse(detect());
      return true;
    }
    if (msg.type === "captcha-inject") {
      sendResponse(inject(msg.kind, msg.token));
      return true;
    }
    return false;
  });
  const offer = () => {
    offerButton().catch(() => {
    });
  };
  if (document.readyState === "complete") setTimeout(offer, 600);
  else window.addEventListener("load", () => setTimeout(offer, 600), { once: true });
  let seen = 0;
  const watcher = new MutationObserver(() => {
    if (++seen > 40) return watcher.disconnect();
    clearTimeout(window.__evesesOfferTimer);
    window.__evesesOfferTimer = setTimeout(offer, 800);
  });
  try {
    watcher.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {
  }
}
