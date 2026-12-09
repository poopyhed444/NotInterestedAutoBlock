(() => {
  "use strict";

  const extension = globalThis.browser ?? globalThis.chrome;
  const page = "ocr/offscreen.html";
  const lookupName = "repeat-filter:locations";
  let creating;

  extension.runtime.onConnect.addListener(port => {
    if (port.name !== lookupName) return;
    const { url, tab, frameId } = port.sender ?? {};
    if (!tab || frameId !== 0 || !/^https:\/\/(?:x|twitter)\.com\/home\/?(?:[?#]|$)/iu.test(url ?? "")) {
      port.disconnect();
      return;
    }

    const origin = new URL(url).origin;
    let helperId;
    let closed = false;
    let reading = false;
    port.onDisconnect.addListener(() => {
      closed = true;
      if (helperId !== undefined) void extension.tabs.remove(helperId).catch(() => {});
    });

    async function read(author) {
      const about = origin + "/" + author + "/about#x-repeat-filter-lookup";
      if (helperId === undefined) {
        const helper = await extension.tabs.create({ url: about, active: false, windowId: tab.windowId });
        helperId = helper.id;
        if (closed) {
          await extension.tabs.remove(helperId).catch(() => {});
          return;
        }
      } else {
        await extension.tabs.update(helperId, { url: about });
      }

      let lastStatus = "page timeout";
      const end = Date.now() + 8_000;
      while (!closed && Date.now() < end) {
        const result = await extension.tabs.sendMessage(helperId, {
          type: "repeat-filter:read-about-location", author
        }).catch(() => null);
        if (["known", "uncertain", "blocked", "rate limited", "page error"].includes(result?.status)) {
          return result;
        }
        // The About heading can appear before its data. Read the existing page for
        // the full window; these messages do not reload it or request more X data.
        lastStatus = result?.status === "label not read" ? result.status : "page timeout";
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      return { status: lastStatus };
    }

    port.onMessage.addListener(author => {
      if (closed || reading || typeof author !== "string" || !/^[a-z0-9_]{1,15}$/u.test(author)) return;
      reading = true;
      read(author).catch(() => ({ status: "blocked" })).then(result => {
        reading = false;
        if (!closed) {
          try { port.postMessage(result); } catch { /* The feed tab may have closed. */ }
        }
      });
    });
  });

  async function openWorkerPage() {
    if (!extension.offscreen) return false;
    if (!creating) {
      creating = (async () => {
        const contexts = await extension.runtime.getContexts({
          contextTypes: ["OFFSCREEN_DOCUMENT"],
          documentUrls: [extension.runtime.getURL(page)]
        });
        if (!contexts.length) {
          await extension.offscreen.createDocument({
            url: page,
            reasons: ["WORKERS"],
            justification: "Read text in images locally with the bundled OCR worker."
          });
        }
        return true;
      })().finally(() => { creating = undefined; });
    }
    return creating;
  }

  async function readImage(source) {
    const allowed = await extension.permissions.contains({ origins: ["https://pbs.twimg.com/*"] });
    if (!allowed || !await openWorkerPage()) return { unavailable: true };
    return extension.runtime.sendMessage({ type: "repeat-filter:ocr-task", source });
  }

  extension.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "repeat-filter:read-image" || typeof message.source !== "string" ||
        !/^https:\/\/(?:x|twitter)\.com\/home(?:[/?#]|$)/iu.test(sender.url ?? "")) return;
    readImage(message.source).then(respond, () => respond({ unavailable: true }));
    return true;
  });
})();
