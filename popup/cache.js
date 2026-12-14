const KEY = "panelCache";
const MAX_AGE_MS = 6 * 60 * 60 * 1e3;
let memo = null;
async function readAll() {
  if (memo) return memo;
  try {
    const s = await browser.storage.local.get(KEY);
    memo = s && s[KEY] || {};
  } catch (e) {
    memo = {};
  }
  return memo;
}
export async function cached(name) {
  const all = await readAll();
  const hit = all[name];
  if (!hit || !hit.at || Date.now() - hit.at > MAX_AGE_MS) return null;
  return hit.value;
}
const FRESH_MS = 5 * 60 * 1e3;
export async function isFresh(name) {
  const all = await readAll();
  const hit = all[name];
  return !!(hit && hit.at && Date.now() - hit.at < FRESH_MS);
}
export async function remember(name, value) {
  if (value === void 0) return;
  const all = await readAll();
  all[name] = { value, at: Date.now() };
  memo = all;
  try {
    await browser.storage.local.set({ [KEY]: all });
  } catch (e) {
  }
}
export async function forgetAll() {
  memo = {};
  try {
    await browser.storage.local.remove(KEY);
  } catch (e) {
  }
}
