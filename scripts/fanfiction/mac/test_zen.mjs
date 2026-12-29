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
    browser: { action: { onClicked: event }, runtime: { onInstalled: event, onMessage: event } },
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
