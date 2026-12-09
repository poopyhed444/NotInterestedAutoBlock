import { runInNewContext } from "node:vm";
import { deepStrictEqual, ok } from "node:assert";

async function harness(readResult) {
  let connect;
  let message;
  let disconnect;
  let clock = 0;
  let reply;
  const operations = [];
  const browser = {
    runtime: {
      onConnect: { addListener: callback => { connect = callback; } },
      onMessage: { addListener() {} }
    },
    tabs: {
      async create(options) { operations.push(["create", options]); return { id: 91 }; },
      async update(id, options) { operations.push(["update", id, options]); },
      async remove(id) { operations.push(["remove", id]); },
      async sendMessage(id, { type, author }) {
        deepStrictEqual([id, type], [91, "repeat-filter:read-about-location"]);
        return readResult(author, clock);
      }
    }
  };
  runInNewContext(await Deno.readTextFile("extension/background.js"), {
    browser, URL,
    Date: { now: () => clock },
    setTimeout: (callback, elapsed) => { clock += elapsed; queueMicrotask(callback); }
  });
  let badSenderRejected = false;
  connect({
    name: "repeat-filter:locations",
    sender: { url: "https://x.com/settings", frameId: 0, tab: { windowId: 1 } },
    disconnect() { badSenderRejected = true; }
  });
  deepStrictEqual(badSenderRejected, true);

  connect({
    name: "repeat-filter:locations",
    sender: { url: "https://x.com/home", frameId: 0, tab: { windowId: 1 } },
    onMessage: { addListener: callback => { message = callback; } },
    onDisconnect: { addListener: callback => { disconnect = callback; } },
    postMessage: response => reply(response)
  });
  const request = author => new Promise(resolve => { reply = resolve; message(author); });
  return { request, operations, disconnect, now: () => clock };
}

Deno.test("location lookups reuse one inactive X tab and release it when the session ends", async () => {
  let reads = 0;
  const { request, disconnect, operations } = await harness(author => {
    if (reads++ === 0) throw Error("Page is still loading");
    if (author === "one") return { status: "known", region: "India" };
    if (author === "two") return { status: "label not read" };
    return { status: "blocked" };
  });
  deepStrictEqual(JSON.parse(JSON.stringify(await request("one"))), { status: "known", region: "India" });
  deepStrictEqual(JSON.parse(JSON.stringify(await request("two"))), { status: "label not read" });
  deepStrictEqual(JSON.parse(JSON.stringify(await request("three"))), { status: "blocked" });
  disconnect();
  deepStrictEqual(JSON.parse(JSON.stringify(operations)), [
    ["create", { url: "https://x.com/one/about#x-repeat-filter-lookup", active: false, windowId: 1 }],
    ["update", 91, { url: "https://x.com/two/about#x-repeat-filter-lookup" }],
    ["update", 91, { url: "https://x.com/three/about#x-repeat-filter-lookup" }],
    ["remove", 91]
  ]);
});

Deno.test("an About heading that precedes its label does not cause an early unknown", async () => {
  const { request, operations } = await harness((_, clock) => clock < 3_000
    ? { status: "label not read" } : { status: "known", region: "India" });
  deepStrictEqual(JSON.parse(JSON.stringify(await request("slow"))), { status: "known", region: "India" });
  deepStrictEqual(operations.length, 1); // Polling the rendered page must not reload it.
});

Deno.test("a stalled or unreachable page is a timeout, not a missing country", async () => {
  const stalled = await harness((_, clock) => clock < 1_000
    ? { status: "label not read" } : { status: "waiting" });
  deepStrictEqual((await stalled.request("stall")).status, "page timeout");
  ok(stalled.now() >= 8_000);
  const unreachable = await harness(() => { throw Error("No content script"); });
  deepStrictEqual((await unreachable.request("offline")).status, "page timeout");
  ok(unreachable.now() >= 8_000);
});

Deno.test("X errors are returned immediately and remain distinct", async () => {
  for (const status of ["rate limited", "page error", "uncertain"]) {
    const lookup = await harness(() => ({ status }));
    deepStrictEqual((await lookup.request("problem")).status, status);
    deepStrictEqual(lookup.now(), 0);
  }
});
