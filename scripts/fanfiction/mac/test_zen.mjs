import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import vm from "node:vm";
const require = createRequire(new URL("../../../client/package.json", import.meta.url));
const { JSDOM } = require("jsdom");
const source = await readFile(new URL("zen/background.js", import.meta.url), "utf8");
const site = "https://www.scribblehub.com";
function fixture(url, html) {
  const dom = new JSDOM(html, { url });
  const event = { addListener() {} };
  const context = vm.createContext({
    browser: {
      tabs: { onUpdated: event, onRemoved: event },
      action: { onClicked: event },
      runtime: { onStartup: event, onInstalled: event, onMessage: event },
    },
    MutationObserver: dom.window.MutationObserver,
    document: dom.window.document,
    location: dom.window.location,
    DOMParser: dom.window.DOMParser,
  });
  vm.runInContext(source, context);
  return context;
}
test("block and login pages never qualify as a session", () => {
  const url = site + "/";
  for (const body of ["Sorry, you have been blocked", '<form><input type="password"></form>', "<div>Sign in</div>"]) {
    assert.equal(fixture(url, body).collect(url, null, true), null);
  }
  assert.equal(fixture(url, '<a href="/logout/">Sign out</a>').collect(url, null, true), "ready");
});
test("chapter excludes navigation, scripts and form fields", () => {
  const url = site + "/read/2-story/chapter/4/";
  const ctx = fixture(
    url,
    '<body class="logged-in"><nav>Private</nav><div id="chp_raw">Hello<script>secret</script><form>Private</form></div></body>',
  );
  assert.equal(ctx.collect(url, null, false), '<div id="chp_raw">Hello</div>');
  assert.equal(ctx.collect(url + "other", null, false), null);
});
test("chapter order is preserved for the server without extra fields", async () => {
  const url = site + "/series/2/story/";
  const ctx = fixture(url, '<body class="logged-in"></body>');
  ctx.fetch = async () => ({
    ok: true,
    text: async () => '<li order="42" data-private="ignored"><a class="toc_a" href="/read/2-story/chapter/8/">Chapter</a></li>',
  });
  assert.equal(await ctx.collect(url, "contents", false), '<li order="42"><a class="toc_a" href="/read/2-story/chapter/8/">Chapter</a></li>');
});

test("the verification tab comes forward once and resumes on sign-in without a click", async () => {
  const ctx = fixture(site + "/", '<a href="/login/">Log in</a>');
  const actions = [];
  const storage = {};
  let message;
  const event = {
    addListener(fn) {
      message = fn;
    },
  };
  const tab = { id: 5, windowId: 3, url: site + "/", status: "complete" };
  Object.assign(ctx.browser, {
    action: { setBadgeText() {}, setTitle() {} },
    storage: { session: { get: async () => storage, set: async (v) => Object.assign(storage, v), remove: async (k) => delete storage[k] } },
    windows: { get: async () => ({ state: "minimized" }), update: async (id, v) => actions.push([id, JSON.stringify(v)]) },
    tabs: {
      get: async () => tab,
      create: async () => tab,
      update: async (id, v) => {
        actions.push([id, JSON.stringify(v)]);
        Object.assign(tab, v);
      },
    },
    scripting: { executeScript: async ({ func, args }) => [{ result: func(...(args ?? [])) }] },
    runtime: {
      connectNative: () => ({
        onMessage: event,
        onDisconnect: { addListener() {} },
        disconnect() {},
        postMessage: (v) => actions.push(JSON.stringify(v)),
      }),
    },
  });
  await ctx.start("scheduled", "ticket", 5);
  await message({ state: "start" });
  assert.equal(actions.at(-1), JSON.stringify({ state: "paused", verification: true }));
  await message({ state: "paused" });
  assert.deepEqual(actions.slice(-4), [
    [5, '{"active":true}'],
    [3, '{"state":"normal"}'],
    [3, '{"focused":true}'],
    [5, '{"url":"https://www.scribblehub.com/login/"}'],
  ]);
  ctx.document.body.innerHTML = '<form><input type="password"></form>';
  await ctx.watchVerification(5);
  assert.equal(storage.verification.tabId, 5);
  const notices = [];
  ctx.browser.runtime.sendMessage = (v) => notices.push(JSON.stringify(v));
  ctx.document.body.innerHTML = '<a href="/logout/">Signed in</a>';
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(notices.includes('{"verified":true}'));
  await ctx.watchVerification(6);
  assert.equal(storage.verification.tabId, 5);
  await Promise.all([ctx.watchVerification(5), ctx.watchVerification(5)]);
  assert.equal(storage.verification, undefined);
  assert.equal(actions.filter((a) => a === '{"mode":"manual"}').length, 1);
});

test("a verification page stays open without submitting or refreshing it", async () => {
  const ctx = fixture(site + "/", "<div>Verify you are human</div>");
  assert.equal(ctx.observeSignIn(), "verify");
  const tab = { id: 9, windowId: 4 };
  const updates = [];
  ctx.browser.tabs.update = async () => {};
  ctx.browser.windows = { get: async () => ({ state: "maximized" }), update: async (id, v) => updates.push([id, v.focused]) };
  await ctx.focusVerification(tab);
  assert.deepEqual(updates, [[4, true]]);
});
