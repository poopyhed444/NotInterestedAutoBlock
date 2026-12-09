(() => {
  "use strict";

  const { normalizeRegion: normalize } = globalThis.XRepeatRegions;
  const POST_LIMIT = 100;
  const RUN_MS = 150_000;
  const SETTLE_MS = 650;
  const HISTORY_LIMIT = 2_000;
  const unknownReasons = {
    "label not read": "No readable location label",
    "not shown": "No readable location label",
    "page timeout": "Page did not finish loading",
    "unavailable": "Location lookup unavailable",
    "uncertain": "X marked the location uncertain",
    "rate limited": "X reported a rate limit",
    "page error": "X showed a page error",
    "blocked": "Account details could not be opened",
    "no saved location": "No saved location or lookup connection"
  };
  const notInterested = /^not interested in this (?:post|tweet)$/u;
  const acknowledgment = /^thanks[.!] (?:(?:x|twitter) will|we(?:['’]ll| will)) use this to make your timeline better[.!]?$/u;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function shown(element) {
    return element?.isConnected && element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === "visible";
  }

  function viewerHandle() {
    return document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')
      ?.getAttribute("href")?.match(/^\/([a-z0-9_]{1,15})\/?$/iu)?.[1]?.toLowerCase() ?? "";
  }

  function openMenus() {
    const menus = [...document.querySelectorAll('[role="menu"], [data-testid="Dropdown"]')].filter(shown);
    return menus.filter(menu => !menus.some(other => other !== menu && menu.contains(other)));
  }

  function menuItems(menu) {
    return [...menu.querySelectorAll('[role="menuitem"], button')].filter(item => {
      const enclosingItem = item.parentElement?.closest('[role="menuitem"]');
      return shown(item) && !item.disabled && item.getAttribute("aria-disabled") !== "true" &&
        !enclosingItem;
    });
  }

  function menuLabel(item) {
    return normalize(item.innerText || item.getAttribute("aria-label"));
  }

  function confirmations(cell) {
    const containers = [cell, ...document.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')];
    const postContent = '[data-testid="tweetText"], [data-testid="User-Name"]';
    return containers.flatMap(container => [container, ...container.querySelectorAll("span, p, div")])
      .filter(element => acknowledgment.test(normalize(element.textContent)) && shown(element) &&
        !element.closest(postContent) && !element.querySelector(postContent));
  }

  async function waitFor(read, assertActive, timeout) {
    const end = performance.now() + timeout;
    do {
      assertActive();
      const value = read();
      if (value) return value;
      await delay(100);
    } while (performance.now() < end);
    return null;
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\s]*[=+@-]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  function exportSession(session) {
    const columns = [
      "started_at_utc", "mode", "target_region", "position", "post_url",
      "author", "saved_region", "location_status", "matches", "previous_feedback_by_extension", "feedback"
    ];
    const rows = session.rows.map((row, i) => [
      session.startedAt, session.mode, session.region, i + 1, postUrl(row),
      row.author, row.region, row.locationStatus, row.region ? row.match : "", row.previousFeedback, row.feedback
    ]);
    const contents = [columns, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([contents], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "x-for-you-" + session.mode + "-" + session.startedAt.slice(0, 10) + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function postUrl(post) {
    return "https://x.com/" + post.author + "/status/" + post.id;
  }

  function create({ storage, getColumn, articleSelector, getPost, getRules, getRegion, makeLocationLookup, refreshFilters }) {
    let panel;
    let active;
    let last;
    let fields;

    function assertActive(session, finishingFeedback = false) {
      if (session.stopped && !finishingFeedback) throw Error("Stopped.");
      if (document.hidden) throw Error("The X tab was hidden.");
      if (getColumn() !== session.column || viewerHandle() !== session.viewer) {
        throw Error("The For You tab or signed-in account changed.");
      }
      if ([...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some(shown)) {
        throw Error("An X dialog opened. Close it and try again.");
      }
    }

    async function send(session, post, row, history, saveHistory) {
      assertActive(session);
      if (getPost(post.article)?.id !== post.id) return;
      if (openMenus().length) throw Error("Close the open X menu and try again.");
      if (!shown(post.caret)) return;
      post.caret.scrollIntoView({ block: "nearest", behavior: "instant" });
      post.caret.click();

      let menu;
      try {
        menu = await waitFor(() => {
          const menus = openMenus();
          if (menus.length > 1) throw Error("More than one X menu opened.");
          return menus[0];
        }, () => assertActive(session), 2_000);
        if (!menu) throw Error("X’s post menu did not open.");

        const items = menuItems(menu);
        const labels = items.map(menuLabel);
        if (!labels.includes("follow @" + post.author)) {
          row.feedback = labels.includes("unfollow @" + post.author)
            ? "You follow this account" : "Follow status unavailable";
          return;
        }
        const feedbackItems = items.filter(item => notInterested.test(menuLabel(item)));
        if (feedbackItems.length !== 1) {
          throw Error("X’s “Not interested in this post” option was unavailable.");
        }
        const [item] = feedbackItems;
        const before = new Set(confirmations(post.cell));

        // Reserve the post locally before sending so reloading during a click cannot repeat it.
        const attempt = { id: post.id, author: post.author, acknowledged: false };
        history.set(post.id, attempt);
        await saveHistory();
        try {
          assertActive(session);
          const current = getPost(post.article);
          const menus = openMenus();
          if (!session.column.contains(post.article) || current?.id !== post.id ||
              current.author !== post.author || current.caret !== post.caret ||
              normalize(getRegion(post.author)) !== normalize(session.region) ||
              menus.length !== 1 || menus[0] !== menu || !menuItems(menu).includes(item) ||
              !notInterested.test(menuLabel(item))) {
            throw Error("X changed the post or menu before feedback could be sent.");
          }
        } catch (error) {
          history.delete(post.id);
          await saveHistory();
          throw error;
        }

        row.feedback = "Unconfirmed";
        item.click();
        const received = await waitFor(() => confirmations(post.cell).find(node => !before.has(node)),
          () => assertActive(session, true), 3_500);
        if (!received) throw Error("X did not show a feedback acknowledgment. Check the post before trying again.");
        attempt.acknowledged = true;
        row.feedback = "Acknowledged";
        session.sentAuthors.add(post.author);
        await saveHistory();
      } finally {
        if (shown(menu)) {
          menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
          await delay(100);
        }
      }
    }

    async function collect(session) {
      const key = "forYouFeedback:" + session.viewer;
      const saved = await storage.get({ [key]: [] });
      const history = new Map(saved[key].map(attempt => [attempt.id, attempt]));
      const previousAuthors = new Set(saved[key].filter(attempt => attempt.acknowledged)
        .map(attempt => attempt.author));
      const saveHistory = () => storage.set({ [key]: [...history.values()].slice(-HISTORY_LIMIT) });
      const visited = new Set();
      const checkedAuthors = new Map();
      let consecutiveReadFailures = 0;
      const runningLabel = session.mode === "sample" ? "Recording sample…" : "Sending X feedback…";
      assertActive(session);
      window.scrollTo({ top: 0, behavior: "instant" });
      await delay(SETTLE_MS);

      const deadline = performance.now() + RUN_MS;
      let lastMovement = performance.now();
      while (performance.now() < deadline) {
        assertActive(session);
        for (const article of session.column.querySelectorAll(articleSelector)) {
          const rect = article.getBoundingClientRect();
          if (!rect.height || rect.bottom <= 0 || rect.top >= innerHeight) continue;
          const post = getPost(article);
          if (!post || post.author === session.viewer || visited.has(post.id)) continue;
          let region = getRegion(post.author);
          let locationStatus = region ? "saved" : checkedAuthors.get(post.author) ?? "no saved location";
          let lookupStop = "";
          if (!region && !checkedAuthors.has(post.author)) {
            session.lookup ??= makeLocationLookup();
            if (session.lookup) {
              showSession();
              fields.status.textContent = "Checking account location for @" + post.author + "…";
              const result = await session.lookup.read(post.author);
              assertActive(session);
              region = result.status === "known" ? result.region ?? "" : "";
              locationStatus = result.status === "known" ? "read from X" : result.status;
              if (result.status === "rate limited") {
                lookupStop = "X reported a rate limit. Checks stopped; wait before starting another run.";
              } else if (result.status === "page error") {
                lookupStop = "X showed an error loading account details. Checks stopped; check X before another run.";
              } else if (result.status === "blocked") {
                lookupStop = "The location tab closed or X could not open account details. Check X before another run.";
              }
              if (["label not read", "not shown", "page timeout", "unavailable"].includes(result.status)) {
                consecutiveReadFailures++;
                if (consecutiveReadFailures >= 3) {
                  lookupStop = "Stopped after 3 consecutive unreadable account pages. Open an unknown account below to check its About page.";
                }
              } else consecutiveReadFailures = 0;
              fields.status.textContent = runningLabel;
            }
            checkedAuthors.set(post.author, locationStatus);
          }
          const match = Boolean(region) && normalize(region) === normalize(session.region);
          const row = {
            id: post.id, author: post.author, region, locationStatus, match,
            previousFeedback: previousAuthors.has(post.author), feedback: ""
          };
          visited.add(post.id);
          session.rows.push(row);
          if (lookupStop) return lookupStop;
          if (match && session.mode === "feedback") {
            if (history.has(post.id)) row.feedback = "Already attempted";
            else if (!session.sentAuthors.has(post.author)) {
              showSession();
              await send(session, post, row, history, saveHistory);
              showSession();
              assertActive(session);
            }
          }
          if (session.sentAuthors.size >= session.limit && session.mode === "feedback") {
            return "Feedback limit reached.";
          }
          if (visited.size >= POST_LIMIT) return "Sample complete.";
        }

        showSession();
        const previousY = scrollY;
        window.scrollBy({ top: Math.max(120, innerHeight * 0.72), behavior: "instant" });
        await delay(SETTLE_MS);
        if (Math.abs(scrollY - previousY) > 1) lastMovement = performance.now();
        if (performance.now() - lastMovement > 7_000) return "X stopped loading more posts.";
      }
      return "Session time limit reached.";
    }

    function showSession() {
      if (!last) return;
      const matches = last.rows.filter(row => row.match);
      const unknownRows = last.rows.filter(row => !row.region);
      const unknown = unknownRows.length;
      const unfamiliar = matches.filter(row => !row.previousFeedback).length;
      const acknowledged = last.rows.filter(row => row.feedback === "Acknowledged").length;
      const unconfirmed = last.rows.filter(row => row.feedback === "Unconfirmed").length;
      const total = last.rows.length;
      const counts = total + " checked · " + matches.length + " " + last.region +
        " matches\n" + (total - unknown) + " known locations · " + unknown + " unknown";
      const result = last.mode === "feedback"
        ? acknowledged + " acknowledged" + (unconfirmed ? " · " + unconfirmed + " unconfirmed" : "")
        : unfamiliar + " matching posts from authors with no prior acknowledgment";
      fields.counts.textContent = counts + "\n" + result;
      fields.details.hidden = unknown === 0;
      const reasons = new Map();
      for (const row of unknownRows) {
        const reason = unknownReasons[row.locationStatus] ?? "Location could not be read";
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      }
      fields.reasons.textContent = [...reasons].map(([reason, count]) => reason + ": " + count).join("\n");
      const unknownAuthors = [...new Map(unknownRows.map(row => [row.author, row])).values()].slice(0, 3);
      fields.unknowns.replaceChildren(...unknownAuthors.map(row => {
        const entry = document.createElement("li");
        const link = document.createElement("a");
        link.href = "https://x.com/" + row.author + "/about";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Check @" + row.author;
        entry.append(link);
        return entry;
      }));
      fields.download.disabled = Boolean(active) || !last.rows.length;
      fields.examples.replaceChildren(...matches.slice(-6).map(row => {
        const entry = document.createElement("li");
        const link = document.createElement("a");
        link.href = postUrl(row);
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "@" + row.author;
        entry.append(link, row.feedback ? " · " + row.feedback : "");
        return entry;
      }));
    }

    async function start(mode) {
      if (active) return;
      const column = getColumn();
      const viewer = viewerHandle();
      const region = fields.region.value.trim();
      if (!column || !viewer || !normalize(region)) {
        fields.status.textContent = "Open For You while signed in, then enter the country or region.";
        return;
      }
      if (!navigator.locks) {
        fields.status.textContent = "Open For You in Chrome or Arc to start a session.";
        return;
      }
      active = last = {
        column, viewer, region, mode, rows: [], sentAuthors: new Set(), stopped: false,
        limit: Number(fields.limit.value), startedAt: new Date().toISOString()
      };
      const session = active;
      for (const input of [fields.region, fields.limit, fields.sample, fields.send]) input.disabled = true;
      fields.stop.hidden = false;
      fields.status.textContent = mode === "sample" ? "Recording sample…" : "Sending X feedback…";
      showSession();
      try {
        fields.status.textContent = await navigator.locks.request("x-repeat-filter-for-you", { ifAvailable: true },
          async lock => {
            if (!lock) throw Error("A session is already running in another X tab.");
            refreshFilters();
            return collect(session);
          });
      } catch (error) {
        fields.status.textContent = error.message || "The session stopped unexpectedly.";
      } finally {
        session.lookup?.close();
        active = null;
        fields.stop.hidden = true;
        for (const input of [fields.region, fields.limit, fields.sample, fields.send]) input.disabled = false;
        showSession();
        refreshFilters();
      }
    }

    function stop() {
      if (!active) return;
      active.stopped = true;
      fields.status.textContent = "Stopping…";
      active.lookup?.close();
    }

    function open() {
      if (!getColumn()) return false;
      if (!panel) {
        panel = document.createElement("section");
        panel.setAttribute("data-x-repeat-filter-ui", "");
        panel.setAttribute("data-x-repeat-feedback", "");
        panel.setAttribute("aria-labelledby", "x-repeat-feedback-title");
        panel.innerHTML = `
          <header>
            <h2 id="x-repeat-feedback-title">For You feedback</h2>
            <button type="button" data-close>Close</button>
          </header>
          <label>Account based in
            <input data-region maxlength="60" list="x-repeat-feedback-regions" placeholder="Enter X’s country or region label">
          </label>
          <datalist id="x-repeat-feedback-regions"></datalist>
          <p>Checks missing locations on X in one background tab during the session.</p>
          <button type="button" data-sample>Record sample</button>
          <div class="x-repeat-feedback-actions">
            <label>Feedback per run
              <select data-limit>
                <option value="1">1 post</option>
                <option value="5">5 posts</option>
                <option value="10">10 posts</option>
              </select>
            </label>
            <button type="button" data-send>Send feedback</button>
          </div>
          <p>Keep this tab in view. Send feedback uses X’s English “Not interested in this post” menu option. <a href="https://help.x.com/en/rules-and-policies/x-automation" target="_blank" rel="noopener">X’s automation rules</a></p>
          <p data-status role="status"></p>
          <p data-counts></p>
          <details data-details hidden>
            <summary>Why locations are unknown</summary>
            <p data-reasons></p>
            <ul data-unknowns aria-label="Check unknown account locations"></ul>
          </details>
          <ul data-examples aria-label="Recent matching posts"></ul>
          <div class="x-repeat-feedback-actions">
            <button type="button" data-download disabled>Download session CSV</button>
            <button type="button" data-stop hidden>Stop</button>
          </div>`;
        fields = Object.fromEntries(["region", "limit", "sample", "send", "status", "counts",
          "details", "reasons", "unknowns", "examples", "download", "stop", "close"].map(key => [key, panel.querySelector("[data-" + key + "]")]));
        fields.close.onclick = () => { stop(); panel.hidden = true; };
        fields.sample.onclick = () => void start("sample");
        fields.send.onclick = () => void start("feedback");
        fields.stop.onclick = stop;
        fields.download.onclick = () => exportSession(last);
        document.body.append(panel);
      }
      if (!active) {
        const regions = [...new Set(getRules().filter(rule => rule.basis === "author" && rule.category === "any")
          .map(rule => rule.region))];
        panel.querySelector("datalist").replaceChildren(...regions.map(region => {
          const option = document.createElement("option");
          option.value = region;
          return option;
        }));
        if (!fields.region.value && regions.length === 1) fields.region.value = regions[0];
      }
      panel.hidden = false;
      if (!active) fields.region.focus();
      return true;
    }

    return { open, get running() { return Boolean(active); } };
  }

  globalThis.XRepeatFeedback = create;
})();
