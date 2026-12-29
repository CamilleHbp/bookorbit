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

async function start(mode, ticket, source) {
  if (running) return;
  running = true;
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
        badge("…", "Checking ScribbleHub updates");
        if (source !== undefined) {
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
        if (tab.status === "complete" && tab.url === current) {
          const [{ result }] = await browser.scripting.executeScript({
            target: { tabId },
            func: collect,
            args: [current, msg.post ?? null, initial],
          });
          if (!result) throw new Error();
          port.postMessage(initial ? { state: "ready" } : { state: "content", url: msg.url, html: result });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error();
    } catch {
      if (!closed) port.postMessage({ state: "paused" });
    }
  });
  port.postMessage({ mode, ticket });
}

browser.action.onClicked.addListener(() => void start("manual"));
browser.runtime.onInstalled.addListener(() => void start("installed"));
browser.runtime.onMessage.addListener((message, sender) => {
  if (
    sender.id === browser.runtime.id &&
    sender.frameId === 0 &&
    /^[a-f0-9]{32}$/.test(message.ticket) &&
    sender.tab &&
    sender.url === site + "/#bookorbit-" + message.ticket
  )
    void start("scheduled", message.ticket, sender.tab.id);
});
