const INTENTS_KEY = "buyIntents";
const TTL_MS = 10 * 60 * 1e3;
function fresh() {
  return globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : "ev-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}
async function all() {
  const s = await browser.storage.local.get(INTENTS_KEY);
  return s && s[INTENTS_KEY] || {};
}
export async function intentKey(scope) {
  const now = Date.now();
  const map = await all();
  for (const k of Object.keys(map)) {
    if (!map[k] || !map[k].at || now - map[k].at > TTL_MS) delete map[k];
  }
  if (!map[scope]) map[scope] = { key: fresh(), at: now };
  await browser.storage.local.set({ [INTENTS_KEY]: map });
  return map[scope].key;
}
export async function spendIntent(scope) {
  const map = await all();
  if (!(scope in map)) return;
  delete map[scope];
  await browser.storage.local.set({ [INTENTS_KEY]: map });
}
