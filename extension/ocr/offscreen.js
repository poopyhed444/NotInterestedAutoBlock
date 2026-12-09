(() => {
  "use strict";

  const runtime = chrome.runtime;
  const maxBytes = 8 * 1024 * 1024;
  let engine;
  let idle;
  let pending = Promise.resolve();

  function getWorker() {
    if (!engine) {
      engine = Tesseract.createWorker("eng", 1, {
        workerBlobURL: false,
        workerPath: runtime.getURL("ocr/worker.min.js"),
        corePath: runtime.getURL("ocr/core-lstm.wasm.js"),
        langPath: runtime.getURL("ocr"),
        cacheMethod: "none"
      }).catch(error => {
        engine = undefined;
        throw error;
      });
    }
    return engine;
  }

  async function recognize(source) {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.host !== "pbs.twimg.com" ||
        !/^\/media\/[a-z0-9_-]+(?:\.(?:jpeg|jpg|png|webp))?$/iu.test(url.pathname)) return "";

    clearTimeout(idle);
    try {
      const response = await fetch(url.href, {
        credentials: "omit", redirect: "error", cache: "force-cache", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(12_000)
      });
      if (!response.ok || !/^image\/(?:png|jpeg|webp)\b/i.test(response.headers.get("content-type") ?? "") ||
          Number(response.headers.get("content-length")) > maxBytes) return "";
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > maxBytes) return "";
      const worker = await getWorker();
      const result = await worker.recognize(bytes);
      return result.data.text.slice(0, 5000);
    } finally {
      idle = setTimeout(() => {
        engine?.then(worker => worker.terminate()).catch(() => {});
        engine = undefined;
      }, 60_000);
    }
  }

  runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "repeat-filter:ocr-task" || sender.id !== runtime.id ||
        typeof message.source !== "string") return;
    const task = pending.then(() => recognize(message.source));
    pending = task.then(() => {}, () => {});
    void task.then(
      text => respond({ text }),
      () => respond({ text: "" })
    ).catch(() => {});
    return true;
  });
})();
