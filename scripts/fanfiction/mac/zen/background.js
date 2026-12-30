const host = "studio.bookorbit.scribble";
const site = "https://www.scribblehub.com";
let running = false;

function badge(text, title) {
  void browser.action.setBadgeText({ text });
  void browser.action.setTitle({ title });
}

function collect(url, post, initial) {
  if (location.href !== url || document.querySelector("input[type=password]")) return null;
  if (!document.querySelector('a[href*="logout"], .logged-in, #wpadminbar, a[href*="/profile/"][class*="user"], .loggedin, .user_panel')) return null;
  if (initial) return "ready";
  if (post) {
    return fetch("/wp-admin/admin-ajax.php", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: post,
    }).then(async (response) => {
      if (!response.ok) return null;
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const items = [...doc.querySelectorAll("a.toc_a[href]")];
      return items.length
        ? items
            .map((item) => {
              const row = document.createElement("li");
              const rank = item.parentElement.getAttribute("order");
              if (rank !== null) row.setAttribute("order", rank);
              const link = document.createElement("a");
              link.className = "toc_a";
              link.href = item.getAttribute("href");
              link.textContent = item.textContent;
              row.append(link);
              return row.outerHTML;
            })
            .join("")
        : null;
    });
  }
  const selectors = location.pathname.startsWith("/read/")
    ? "#chp_raw"
    : location.pathname.endsWith("/stats/")
      ? "table.table_pro_overview"
      : "link[rel=canonical], .fic_title, .auth_name_fic, div.author, .wi_fic_desc, .wi_fic_showtags_inner, a.fic_genre, ul.ul_rate_expand, span[title^=Last], .fic_image, .fic_date_pub";
  return [...document.querySelectorAll(selectors)]
    .map((node) => {
      const clone = node.cloneNode(true);
      clone.querySelectorAll("script,form,iframe,style,nav,header,footer,input,button,object,embed").forEach((el) => el.remove());
      return clone.outerHTML;
    })
    .join("");
}

// Inject only in the verification tab. Never read credentials or submit a form.
function observeSignIn() {
  function state() {
    if (document.querySelector("input[type=password]")) return "login";
    if (document.querySelector('a[href*="logout"], .logged-in, #wpadminbar, a[href*="/profile/"][class*="user"], .loggedin, .user_panel'))
      return "ready";
    return document.querySelector('.fic_title, #chp_raw, a[href^="/login/"], a[href^="https://www.scribblehub.com/login/"]') ? "guest" : "verify";
  }
  const initial = state();
  if (initial !== "ready") {
    const observer = new MutationObserver(() => {
      if (state() === "ready") {
        observer.disconnect();
        void browser.runtime.sendMessage({ verified: true });
      }
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "href", "type"] });
  }
  return initial;
}

async function focusVerification(tab) {
  await browser.tabs.update(tab.id, { active: true });
  const win = await browser.windows.get(tab.windowId);
  if (win.state === "minimized") await browser.windows.update(tab.windowId, { state: "normal" });
  await browser.windows.update(tab.windowId, { focused: true });
}

async function watchVerification(tabId, first = false) {
  const { verification } = await browser.storage.session.get("verification");
  if (running || verification?.tabId !== tabId) return;
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab) {
    await dismissVerification(tabId);
    return;
  }
  if (!tab.url?.startsWith(site + "/")) return;
  if (first) await focusVerification(tab).catch(() => {});
  if (tab.status !== "complete") return;
  const [{ result }] = await browser.scripting.executeScript({ target: { tabId }, func: observeSignIn });
  if (running || (await browser.storage.session.get("verification")).verification?.tabId !== tabId) return;
  if (result === "guest" && !tab.url.startsWith(site + "/login/")) {
    await browser.tabs.update(tabId, { url: site + "/login/" });
  } else if (result === "ready" && (!first || verification.sawChallenge)) {
    await start("manual", undefined, tabId);
  }
}

browser.tabs.onUpdated.addListener(
  (tabId, change) => {
    if (!running && change.status === "complete") void watchVerification(tabId).catch(() => {});
  },
  { properties: ["status"] },
);

async function dismissVerification(tabId) {
  if ((await browser.storage.session.get("verification")).verification?.tabId === tabId) {
    await browser.storage.session.remove("verification");
    if (!running) await browser.runtime.sendNativeMessage(host, { mode: "dismissed" });
  }
}
browser.tabs.onRemoved.addListener(dismissVerification);

browser.runtime.onStartup.addListener(() => void browser.runtime.sendNativeMessage(host, { mode: "startup" }));

async function start(mode, ticket, source) {
  if (running) return;
  running = true;
  if (mode === "manual") await browser.storage.session.remove("verification");

  let sawChallenge = false;
  const port = browser.runtime.connectNative(host);
  let tabId;
  let current = site + "/";
  let closed = false;
  async function finish(state) {
    if (closed) return;
    closed = true;
    running = false;
    port.disconnect();
    const success = ["done", "installed", "busy", "expired"].includes(state);
    badge(success ? "" : "!", success ? "Check ScribbleHub updates" : "Check your ScribbleHub sign-in, then click to retry");
    if (state === "paused" && tabId !== undefined) {
      badge("!", "Finish verification in Zen to resume ScribbleHub updates");
      await browser.storage.session.set({ verification: { tabId, sawChallenge } });
      await watchVerification(tabId, true).catch(() => {});
      return;
    }
    if (tabId !== undefined) {
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (success && tab?.url === current && !tab.pendingUrl) await browser.tabs.remove(tabId);
      else if (tab && !success) await browser.tabs.update(tabId, { active: true });
    }
  }
  port.onDisconnect.addListener(() => {
    void port.error;
    void finish("error");
  });
  port.onMessage.addListener(async (msg) => {
    if (closed) return;
    try {
      if (msg.state !== "start" && msg.state !== "page") return await finish(msg.state);
      const initial = msg.state === "start";
      if (initial) {
        await browser.storage.session.remove("verification");
        badge("…", "Checking ScribbleHub updates");
        if (source !== undefined) {
          const tab = await browser.tabs.get(source);
          if (!tab.url?.startsWith(site + "/")) throw new Error();
          tabId = source;
          await browser.tabs.update(tabId, { url: current });
        } else {
          tabId = (await browser.tabs.create({ url: current, active: true })).id;
        }
      } else if (msg.post) {
        const match = /^\/series\/(\d+)\/[^/]+\/$/.exec(new URL(current).pathname);
        if (
          !match ||
          msg.url !== site + "/wp-admin/admin-ajax.php" ||
          msg.post !== "action=wi_getreleases_pagination&pagenum=-1&mypostid=" + match[1]
        )
          throw new Error();
      } else {
        const next = new URL(msg.url);
        if (
          next.origin !== site ||
          next.href !== site + next.pathname ||
          !/^\/(?:series\/\d+\/[\w-]+\/(?:stats\/)?|read\/\d+-[\w-]+\/chapter\/\d+\/?)$/.test(next.pathname)
        )
          throw new Error();
        if ((await browser.tabs.get(tabId)).url !== current) throw new Error();
        current = msg.url;
        await browser.tabs.update(tabId, { url: current });
      }
      for (let attempt = 0; attempt < 130 && !closed; attempt++) {
        const tab = await browser.tabs.get(tabId);
        if (tab.status === "complete" && tab.url?.startsWith(site + "/login/") && !tab.pendingUrl && attempt > 1) {
          sawChallenge = true;
          throw new Error();
        }
        if (tab.status === "complete" && tab.url === current && !tab.pendingUrl) {
          const [{ result }] = await browser.scripting.executeScript({
            target: { tabId },
            func: collect,
            args: [current, msg.post ?? null, initial],
          });
          if (!result) {
            sawChallenge = initial || (result === null && !msg.post);
            throw new Error();
          }
          port.postMessage(initial ? { state: "ready" } : { state: "content", url: msg.url, html: result });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error();
    } catch {
      if (!closed) port.postMessage({ state: "paused", verification: sawChallenge });
    }
  });
  port.postMessage({ mode, ticket });
}

browser.action.onClicked.addListener(() => void start("manual"));
browser.runtime.onInstalled.addListener(() => void start("installed"));
browser.runtime.onMessage.addListener((message, sender) => {
  if (message.verified === true && sender.id === browser.runtime.id && sender.frameId === 0 && sender.tab && sender.url?.startsWith(site + "/")) {
    void watchVerification(sender.tab.id).catch(() => {});
    return;
  }
  if (
    sender.id === browser.runtime.id &&
    sender.frameId === 0 &&
    /^[a-f0-9]{32}$/.test(message.ticket) &&
    sender.tab &&
    sender.url === site + "/#bookorbit-" + message.ticket
  )
    void start("scheduled", message.ticket, sender.tab.id);
});
