import { runInNewContext } from "node:vm";

Deno.test("popup shows scan counts, disabled status, and recovery when the tab has no connection", async () => {
  const elements = new Map();
  const queue = [];
  let report = { mode: "feed", checked: 12, folded: 0, flagged: 0, filtering: true };
  let fail = false;
  const defaults = { enabled: true, foldPosts: true, foldReplies: true, labelBait: true };
  const context = {
    document: {
      getElementById(key) {
        if (!elements.has(key)) {
          elements.set(key, { id: key, textContent: "", addEventListener() {}, replaceChildren() {} });
        }
        return elements.get(key);
      }
    },
    browser: {
      storage: { local: { get: async () => ({ ...defaults, regionRules: [] }) }, onChanged: { addListener() {} } },
      tabs: {
        query: async () => [{ id: 5 }],
        sendMessage: async (id, message) => {
          if (fail || id !== 5 || message.type !== "repeat-filter:page-status") throw Error("No tab");
          return report;
        }
      }
    },
    XRepeatFilter: { defaults },
    XRepeatRegions: { ruleName: () => "" },
    setTimeout: callback => queue.push(callback)
  };
  await runInNewContext(await Deno.readTextFile("extension/settings.js"), context);
  await new Promise(resolve => setTimeout(resolve, 0));

  const check = (mode, counts = "") => {
    if (elements.get("page-mode").textContent !== mode ||
        elements.get("page-counts").textContent !== counts) {
      throw Error("Incorrect popup status");
    }
  };
  check("Scanning For You", "12 checked · 0 folded · 0 flagged");
  report = { mode: "thread", checked: 8, folded: 3, flagged: 0, filtering: true };
  await queue.shift()();
  check("Scanning replies", "8 checked · 3 folded");
  report = { mode: "paused" };
  await queue.shift()();
  check("Paused");
  fail = true;
  await queue.shift()();
  check("Page not connected", "Open x.com or reload the current X tab.");
});
