(async () => {
  "use strict";

  const extension = globalThis.browser ?? globalThis.chrome;
  const { defaults } = globalThis.XRepeatFilter;
  const { ruleName } = globalThis.XRepeatRegions;
  const fields = Object.keys(defaults).map(key => document.getElementById(key));
  const status = document.getElementById("status");
  const pageMode = document.getElementById("page-mode");
  const pageCounts = document.getElementById("page-counts");
  const pickExample = document.getElementById("pick-example");
  const addCountry = document.getElementById("add-country");
  const openFeedback = document.getElementById("open-feedback");
  const pickStatus = document.getElementById("pick-status");
  const ruleList = document.getElementById("region-rules");
  const readScreenshots = document.getElementById("read-screenshots");
  const imageStatus = document.getElementById("image-status");
  const imageOrigins = { origins: ["https://pbs.twimg.com/*"] };

  if (extension.offscreen) {
    document.getElementById("ocr-option").hidden = false;
    readScreenshots.addEventListener("change", async () => {
      try {
        const allowed = !readScreenshots.checked || await extension.permissions.request(imageOrigins);
        const ocrEnabled = readScreenshots.checked && allowed;
        readScreenshots.checked = ocrEnabled;
        await extension.storage.local.set({ ocrEnabled });
        status.textContent = allowed ? "" : "To read image text, allow access to X’s image host.";
      } catch {
        readScreenshots.checked = false;
        status.textContent = "Couldn’t enable screenshot text recognition.";
      }
    });
  }

  async function tellPage(type) {
    const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
    return extension.tabs.sendMessage(tab.id, { type });
  }

  function showRules(rules) {
    const elements = rules.map(rule => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = ruleName(rule);
      name.title = rule.basis === "author" ? "Author’s public location" : "Source shown on the post";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + name.textContent);
      remove.addEventListener("click", async () => {
        try {
          const current = await extension.storage.local.get({ regionRules: [] });
          await extension.storage.local.set({ regionRules: current.regionRules.filter(item => item.id !== rule.id) });
        } catch {
          status.textContent = "Couldn’t remove the rule.";
        }
      });
      row.append(name, remove);
      return row;
    });
    ruleList.replaceChildren(...elements);
  }

  pickExample.addEventListener("click", async () => {
    try {
      const picking = await tellPage("repeat-filter:pick-region-example");
      pickStatus.textContent = picking
        ? "Close this popup, then select Use as example above a post."
        : "Open For You to pick an example.";
    } catch {
      pickStatus.textContent = "Reload x.com and try again.";
    }
  });

  addCountry.addEventListener("click", async () => {
    try {
      if (await tellPage("repeat-filter:open-country-rule")) window.close();
      else pickStatus.textContent = "Open For You to add a country rule.";
    } catch {
      pickStatus.textContent = "Reload x.com and try again.";
    }
  });

  openFeedback.addEventListener("click", async () => {
    try {
      if (await tellPage("repeat-filter:open-feedback")) window.close();
      else pickStatus.textContent = "Open For You to start a feedback session.";
    } catch {
      pickStatus.textContent = "Reload x.com and try again.";
    }
  });

  function displayPage(mode, counts = "") {
    if (pageMode.textContent !== mode) pageMode.textContent = mode;
    if (pageCounts.textContent !== counts) pageCounts.textContent = counts;
  }

  async function refreshPageStatus() {
    try {
      const report = await tellPage("repeat-filter:page-status");
      pickExample.disabled = report.mode !== "feed";
      addCountry.disabled = report.mode !== "feed";
      openFeedback.disabled = !report.feedbackAvailable;
      pickExample.textContent = report.picking ? "Stop picking" : "Add rule from a post";
      const imageMessage = report.imageReader === "reading" ? "Reading screenshot text…" :
        report.imageReader === "unavailable" ? "Screenshot reading unavailable. Re-enable it or reload X." : "";
      if (imageStatus.textContent !== imageMessage) imageStatus.textContent = imageMessage;
      if (report.mode === "paused") {
        displayPage("Paused");
      } else if (report.mode === "waiting") {
        displayPage("Waiting for X to load");
      } else if (report.mode === "other") {
        if (report.publicRegion) displayPage("Account based in", report.publicRegion);
        else displayPage("Connected to X", "Open For You or a post’s replies to start checking.");
      } else {
        const thread = report.mode === "thread";
        const surface = thread ? "replies" : "For You";
        if (!report.filtering) {
          displayPage("Filters off for " + surface);
          return;
        }
        const stats = report.checked + " checked · " + report.folded + " folded" +
          (thread ? "" : " · " + report.flagged + " flagged");
        displayPage("Scanning " + surface, stats +
          (report.regionalFolded ? " · " + report.regionalFolded + " region matches" : "") +
          (report.withKnownLocation !== undefined ? " · " + report.withKnownLocation + " known locations" : ""));
      }
    } catch {
      pickExample.disabled = true;
      addCountry.disabled = true;
      openFeedback.disabled = true;
      displayPage("Page not connected", "Open x.com or reload the current X tab.");
    }
  }

  async function pollPageStatus() {
    await refreshPageStatus();
    setTimeout(pollPageStatus, 900);
  }

  void pollPageStatus();

  try {
    const saved = await extension.storage.local.get({ ...defaults, regionRules: [], ocrEnabled: false });
    showRules(saved.regionRules);
    readScreenshots.checked = Boolean(saved.ocrEnabled);
    extension.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.regionRules) showRules(changes.regionRules.newValue ?? []);
    });
    for (const field of fields) {
      field.checked = saved[field.id];
      field.addEventListener("change", async () => {
        const value = field.checked;
        try {
          await extension.storage.local.set({ [field.id]: value });
          status.textContent = "";
        } catch {
          field.checked = !value;
          status.textContent = "Couldn’t save the setting.";
        }
      });
    }
  } catch {
    fields.forEach(field => { field.disabled = true; });
    status.textContent = "Couldn’t load the settings.";
  }
})();
