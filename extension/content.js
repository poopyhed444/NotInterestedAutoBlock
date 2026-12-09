(() => {
  "use strict";

  const { defaults, cluster, baitReason } = globalThis.XRepeatFilter;
  const { storageDefaults, MAX_RULES, rememberRegion, knownAuthorRegion, findRule, mayNeedImages, ruleName } =
    globalThis.XRepeatRegions;
  const extension = globalThis.browser ?? globalThis.chrome;
  const storage = globalThis.XRepeatStorage ?? extension?.storage;
  const primarySelector = '[data-testid="primaryColumn"]';
  const articleSelector = 'article[data-testid="tweet"]';
  const cellSelector = '[data-testid="cellInnerDiv"]';
  const quoteSelector = '[data-testid="quoteTweet"], [data-testid="quotedTweet"], div[role="link"][tabindex]';
  const ownedSelector = "[data-x-repeat-filter-ui]";
  const threadEnd = /^(?:discover more|explore more|more posts|descubre más|découvrir plus|さらに表示|もっと見る|发现更多|探索更多)$/iu;
  const maxHistory = 300;

  const allDefaults = { ...defaults, ...storageDefaults };
  let settings = { ...allDefaults };
  let pageKey = "";
  let history = new Map();
  let groups = [];
  let openGroups = new Set();
  let threadStream = null;
  let ancestors = new Set();
  let timer;
  let currentColumn;
  let pageReport = { mode: "waiting" };
  let pickingExample = false;
  let remembering = false;
  let readingImage = false;
  let imageReaderUnavailable = false;
  const recognizedImages = new Map();
  const revealedRegionalPosts = new Set();
  const controls = new Map();
  const feedback = extension && globalThis.XRepeatFeedback?.({
    storage: storage.local,
    getColumn: feedbackColumn,
    articleSelector,
    getPost: feedbackPostFrom,
    getRules: () => settings.regionRules,
    getRegion: author => knownAuthorRegion(settings.accountRegions, author),
    makeLocationLookup,
    refreshFilters: render
  });

  function statusFromPath(path) {
    const match = /^\/([^/]+)\/status\/(\d+)\/?$/u.exec(path);
    if (match) return { id: match[2], author: match[1].toLowerCase() };
    const internal = /^\/i\/web\/status\/(\d+)\/?$/u.exec(path);
    return internal ? { id: internal[1], author: "" } : null;
  }

  function ownElements(article, selector) {
    return [...article.querySelectorAll(selector)].filter(element => {
      const quote = element.closest(quoteSelector);
      return element.closest(articleSelector) === article && (!quote || quote.contains(article));
    });
  }

  function postFrom(article) {
    if (article.parentElement?.closest(articleSelector)) return null;
    if (article.closest('[data-testid="placementTracking"]') ||
        article.querySelector('[data-testid="promotedIndicator"]')) return null;

    const time = ownElements(article, "time")[0];
    const link = time?.closest("a[href]") ??
      ownElements(article, 'a[data-testid="tweetTimestamp"][href]')[0];
    const status = link ? statusFromPath(new URL(link.href, location.href).pathname) : null;
    const id = status?.id ?? article.getAttribute("data-tweet-id");
    if (!id || !/^\d+$/u.test(id)) return null;

    const author = status?.author || ownElements(article, '[data-testid="User-Name"] a[href]')[0]
      ?.getAttribute("href")?.match(/^\/([a-z0-9_]{1,15})$/iu)?.[1]?.toLowerCase() || "";
    const ownText = ownElements(article, '[data-testid="tweetText"]')[0]?.textContent?.trim() ?? "";
    const quote = article.querySelector(quoteSelector);
    // Quotes with different sources can express very different things using the same caption.
    const hasQuote = Boolean(quote && quote !== article &&
      quote.querySelector('[data-testid="tweetText"], time, [data-testid="User-Name"]'));
    const excerpt = ownElements(article, '[data-testid="tweet-text-show-more-link"]').length > 0;
    const text = hasQuote || excerpt ? "" : ownText;
    const media = hasQuote || excerpt ? "" : ownElements(article, '[data-testid="tweetPhoto"] img, [data-testid="videoPlayer"] video, [data-testid="videoPlayer"] img')
      .map(element => mediaKey(element.poster) || mediaKey(element.currentSrc) ||
        mediaKey(element.getAttribute("src")))
      .filter(Boolean).sort().join("|");
    const photos = article.querySelectorAll('[data-testid="tweetPhoto"] img');
    const imageUrls = [...new Set([...photos].map(photo => photo.currentSrc || photo.getAttribute("src"))
      .filter(source => mediaKey(source).startsWith("photo:")))].slice(0, 4);
    const imageAlt = [...photos].map(photo => photo.getAttribute("alt") ?? "")
      .filter(alt => alt && !/^(?:image|photo|media)$/iu.test(alt)).slice(0, 4).join(" ");
    const sourceLinks = [...article.querySelectorAll('[data-testid="tweetText"] a[href]')]
      .map(anchor => anchor.getAttribute("title") || anchor.getAttribute("href")).join(" ");
    return {
      article, id, author, text, media, ownText, imageUrls, imageAlt, sourceLinks, hasQuote,
      imageKeys: imageUrls.map(mediaKey)
    };
  }

  function mediaKey(source) {
    if (!source) return "";
    try {
      const url = new URL(source, location.href);
      if (url.hostname !== "pbs.twimg.com") return "";
      const path = url.pathname.match(/^\/media\/([^/.]+)(?:\.[a-z]+)?$/iu);
      if (path) return "photo:" + path[1];
      const video = url.pathname.match(/^\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\/([^/]+)/u);
      return video ? "video:" + video[1].replace(/\.[a-z]+$/iu, "") : "";
    } catch {
      return "";
    }
  }

  function contextFor(column, requireForYouLabel = false) {
    const path = location.pathname;
    if (path === "/home" || path === "/home/") {
      for (const list of column.querySelectorAll('[role="tablist"]')) {
        const [first, second] = list.querySelectorAll('[role="tab"], a[aria-selected]');
        if (!second) continue;
        const labels = [first.getAttribute("aria-label") ?? "", first.textContent.trim()];
        const forYouTab = labels.some(label =>
          /^(?:for you|para ti|pour vous|für dich|per te|para você|おすすめ|为你推荐|為你推薦|추천)$/iu.test(label)
        );
        // X's Home tab bar places For You first and can use selected links in place of tab roles.
        if (forYouTab || (!requireForYouLabel && (list.closest('[data-testid="ScrollSnap-List"]') ||
            (first.matches("a[aria-selected]") && second.matches("a[aria-selected]"))))) {
          return first.getAttribute("aria-selected") === "true" ? { key: "for-you" } : null;
        }
      }
      return null;
    }
    const status = statusFromPath(path);
    return status ? { key: "thread:" + status.id, threadId: status.id } : null;
  }

  function feedbackColumn() {
    const column = document.querySelector(primarySelector);
    return column && contextFor(column, true)?.key === "for-you" ? column : null;
  }

  function feedbackPostFrom(article) {
    const post = postFrom(article);
    if (!post || !/^[a-z0-9_]{1,15}$/u.test(post.author) || post.hasQuote) return null;
    const context = ownElements(article, '[data-testid="socialContext"]')[0]?.textContent.trim();
    if (/\b(?:reposted|retweeted|replied)$/iu.test(context ?? "") ||
        ownElements(article, '[data-testid="replyingTo"], [data-testid="replyingToContext"]').length) return null;
    const caret = ownElements(article, '[data-testid="caret"]')[0];
    const cell = article.closest(cellSelector);
    return cell && caret ? { article, cell, caret, id: post.id, author: post.author } : null;
  }

  function reset(key) {
    pageKey = key;
    history = new Map();
    groups = [];
    openGroups = new Set();
    threadStream = null;
    ancestors = new Set();
    revealedRegionalPosts.clear();
  }

  function readPublicRegion(author) {
    const match = /^\/([a-z0-9_]{1,15})\/about\/?$/iu.exec(location.pathname);
    if (!match || match[1].toLowerCase() !== author) {
      return { status: /^\/(?:i\/flow\/|account\/access|login(?:\/|$))/u.test(location.pathname) ? "blocked" : "waiting" };
    }
    const aboutTitle = /about this account/iu;
    const dialog = [...document.querySelectorAll('[role="dialog"]')]
      .find(element => aboutTitle.test(element.textContent));
    const panel = dialog ?? document.querySelector(primarySelector);
    if (!panel) return { status: "waiting" };
    const pageMessages = [panel, ...panel.querySelectorAll('span, p, div, [role="alert"]')]
      .filter(element => !element.closest(articleSelector + ', [data-testid="UserDescription"], [data-testid="User-Name"], [data-testid="UserName"]'))
      .map(element => element.textContent.trim());
    if (pageMessages.some(text => /^(?:rate limit exceeded|too many requests|you are rate limited)(?:[.!\s]|$)/iu.test(text))) {
      return { status: "rate limited" };
    }
    if (pageMessages.some(text => /^(?:something went wrong|oops, something went wrong|failed to load)(?:[.!\s]|$)/iu.test(text))) {
      return { status: "page error" };
    }
    if (!aboutTitle.test(panel.textContent)) return { status: "waiting" };
    if (panel.querySelector('[role="progressbar"], [aria-busy="true"]')) return { status: "waiting" };
    const warnings = [...panel.querySelectorAll('[aria-label], [title]')].flatMap(element =>
      [element.getAttribute("aria-label"), element.getAttribute("title")]);
    if ([panel.textContent, ...warnings].some(text =>
      /may not be accurate|(?:location|country|region).{0,35}(?:inaccurate|may be incorrect)/iu.test(text ?? ""))) {
      return { status: "uncertain" };
    }

    const labels = panel.querySelectorAll("span, div, dt, p");
    for (const label of labels) {
      if (label.closest(articleSelector) || !/^account based in:?$/iu.test(label.textContent.trim())) continue;
      const value = [label.nextElementSibling, label.parentElement?.nextElementSibling,
        label.parentElement?.parentElement?.nextElementSibling]
        .filter(element => element && panel.contains(element) && !element.matches('button, [role="button"]'))
        .map(element => element.textContent.trim())
        .find(value => /^[\p{L}\p{M}][\p{L}\p{M} .,’'()\-]{1,59}$/u.test(value) &&
          !/^(?:about this account|date joined|verified(?: since)?|connected via|account based in|unknown|not available|username changes?|web|info|learn more)$|\b(?:app store|android app)\b/iu.test(value));
      if (value) return { status: "known", region: value };
    }
    // Absence in the rendered page does not prove X has no location for this author.
    return { status: "label not read" };
  }

  async function cachePublicRegion(author, region) {
    const save = async () => {
      const { accountRegions } = await storage.local.get({ accountRegions: {} });
      const updated = rememberRegion(accountRegions, author, region);
      if (updated !== accountRegions) await storage.local.set({ accountRegions: updated });
      settings.accountRegions = updated;
    };
    if (globalThis.navigator?.locks) {
      await navigator.locks.request("x-repeat-filter-location-cache", save);
    } else await save();
  }

  function observePublicRegion() {
    const author = /^\/([a-z0-9_]{1,15})\/about\/?$/iu.exec(location.pathname)?.[1].toLowerCase();
    if (!settings.enabled || !author || !storage || location.hash === "#x-repeat-filter-lookup") return "";
    const { region } = readPublicRegion(author);
    if (!region) return "";
    if (!remembering && rememberRegion(settings.accountRegions, author, region) !== settings.accountRegions) {
      remembering = true;
      cachePublicRegion(author, region).catch(() => {}).finally(() => { remembering = false; });
    }
    return region;
  }

  function makeLocationLookup() {
    const port = extension?.runtime?.connect?.({ name: "repeat-filter:locations" });
    if (!port) return null;
    let resolvePending;
    let closed = false;
    function finish(result) {
      const resolve = resolvePending;
      resolvePending = undefined;
      resolve?.(result);
    }
    port.onMessage.addListener(finish);
    port.onDisconnect.addListener(() => {
      closed = true;
      finish({ status: "blocked" });
    });
    return {
      async read(author) {
        if (closed) return { status: "blocked" };
        const result = await new Promise(resolve => {
          resolvePending = resolve;
          try {
            port.postMessage(author);
          } catch {
            finish({ status: "blocked" });
          }
        });
        if (result.status === "known") await cachePublicRegion(author, result.region);
        return result;
      },
      close() {
        if (closed) return;
        closed = true;
        port.disconnect();
        finish({ status: "waiting" });
      }
    };
  }

  function startPicking() {
    if (!settings.enabled || !storage || !currentColumn || contextFor(currentColumn)?.key !== "for-you") return false;
    pickingExample = !pickingExample;
    render();
    return pickingExample;
  }

  async function saveRule(rule) {
    const saved = await storage.local.get(storageDefaults);
    if (saved.regionRules.length >= MAX_RULES) throw Error("Remove a rule before adding another.");
    const changed = { regionRules: [...saved.regionRules, rule] };
    await storage.local.set(changed);
    settings = { ...settings, ...changed };
    pickingExample = false;
    render();
  }

  function editExample(post) {
    globalThis.XRepeatRuleEditor(post, saveRule, knownAuthorRegion(settings.accountRegions, post.author));
  }

  function openCountryRule() {
    if (!settings.enabled || !storage || !currentColumn || contextFor(currentColumn)?.key !== "for-you") return false;
    globalThis.XRepeatRuleEditor(null, saveRule);
    return true;
  }

  function imageTextFor(post) {
    return post.imageKeys.map(key => recognizedImages.get(key) ?? "").filter(Boolean).join(" ");
  }

  function readNextImage(posts) {
    if (!settings.ocrEnabled || imageReaderUnavailable || readingImage || !extension?.runtime?.sendMessage) return;
    // Focus on the viewport and let X continue rendering while text is read locally.
    for (const post of posts) {
      if (!mayNeedImages(post, settings.regionRules, settings.accountRegions)) continue;
      const rect = post.article.getBoundingClientRect();
      if (!rect.height || rect.bottom < -120 || rect.top > innerHeight + 120) continue;
      const source = post.imageUrls.find(url => !recognizedImages.has(mediaKey(url)));
      if (!source) continue;
      readingImage = true;
      extension.runtime.sendMessage({ type: "repeat-filter:read-image", source }).then(result => {
        if (result?.unavailable) {
          imageReaderUnavailable = true;
          return;
        }
        recognizedImages.set(mediaKey(source), result?.text ?? "");
        if (recognizedImages.size > 250) recognizedImages.delete(recognizedImages.keys().next().value);
      }).catch(() => { imageReaderUnavailable = true; }).finally(() => {
        readingImage = false;
        schedule();
      });
      return;
    }
  }

  function replyParent(post, threadId) {
    const parentLink = ownElements(post.article, '[data-testid="replyingTo"] a[href*="/status/"]')[0];
    const parent = parentLink && statusFromPath(new URL(parentLink.href, location.href).pathname);
    return parent?.id ?? threadId;
  }

  function threadReplies(posts, column, threadId) {
    const rootIndex = posts.findIndex(post => post.id === threadId);
    if (rootIndex >= 0) {
      const root = posts[rootIndex].article;
      const cell = root.closest(cellSelector);
      threadStream = cell?.parentElement ?? column;
      for (const post of posts.slice(0, rootIndex)) ancestors.add(post.id);
    }

    // A missing root is normal on a virtualized page. Reuse its stream only while it is mounted.
    if (!threadStream?.isConnected) return [];
    const boundary = [...threadStream.querySelectorAll('h2, [role="heading"]')]
      .find(heading => threadEnd.test(heading.textContent.trim()) &&
        !heading.closest(articleSelector) &&
        (rootIndex < 0 || (posts[rootIndex].article.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)));

    return posts.slice(rootIndex + 1).filter(post => {
      const { article, id } = post;
      if (id === threadId || ancestors.has(id) || !threadStream.contains(article)) return false;
      if (boundary && !(article.compareDocumentPosition(boundary) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      return true;
    });
  }

  function updateGroupIndex(posts, threadId) {
    let changed = false;
    const displayed = new Set(posts.map(post => post.id));
    for (const { id, text, media, author, article } of posts) {
      const parentId = threadId ? replyParent({ article }, threadId) : "";
      const old = history.get(id);
      if (old?.text === text && old.media === media && old.author === author && old.parentId === parentId) continue;
      history.set(id, { id, text, media, author, parentId, reply: Boolean(threadId) });
      changed = true;
    }

    if (history.size > maxHistory) {
      for (const id of history.keys()) {
        if (history.size <= maxHistory) break;
        if (!displayed.has(id)) history.delete(id);
      }
      while (history.size > maxHistory) history.delete(history.keys().next().value);
      changed = true;
    }
    if (!changed) return;

    groups = cluster(history.values());
    const ids = new Set(groups.map(group => group.first.id));
    openGroups = new Set([...openGroups].filter(key => ids.has(key)));
  }

  function render() {
    const column = document.querySelector(primarySelector);
    currentColumn = column;
    const publicRegion = observePublicRegion();
    const context = settings.enabled && column && contextFor(column);
    const key = context?.key ?? "";
    if (pageKey !== key) reset(key);
    if (!context) {
      pickingExample = false;
      apply(new Map());
      pageReport = publicRegion ? { mode: "other", publicRegion } :
        { mode: !settings.enabled ? "paused" : column ? "other" : "waiting" };
      return;
    }

    if (feedback?.running && key === "for-you") {
      apply(new Map());
      pageReport = { mode: "feed", filtering: false };
      return;
    }

    const { threadId } = context;
    const shouldFold = threadId ? settings.foldReplies : settings.foldPosts;
    let posts = [...column.querySelectorAll(articleSelector)].map(postFrom).filter(Boolean);
    if (threadId) posts = threadReplies(posts, column, threadId);
    const desired = new Map();

    if (!threadId && settings.regionRules.length) {
      const unmatched = [];
      for (const post of posts) {
        const rule = findRule(post, settings.regionRules, settings.accountRegions, imageTextFor(post));
        if (!rule) {
          unmatched.push(post);
          continue;
        }
        const revealed = revealedRegionalPosts.has(post.id);
        desired.set(post.article, {
          folded: !revealed,
          regional: { postId: post.id, label: ruleName(rule), revealed }
        });
      }
      readNextImage(unmatched);
    }

    if (!threadId && settings.labelBait) {
      for (const post of posts) {
        const reason = baitReason(post.ownText);
        if (reason && !desired.has(post.article)) desired.set(post.article, { reason });
      }
    }

    if (shouldFold) {
      updateGroupIndex(posts, threadId);
      const byId = new Map(posts.filter(post => !desired.get(post.article)?.regional)
        .map(post => [post.id, post]));
      for (const group of groups) {
        const key = group.first.id;
        const copies = group.entries
          .filter(entry => entry.id !== key && byId.has(entry.id))
          .map(entry => byId.get(entry.id).article);
        if (!copies.length) continue;

        const representative = byId.get(key)?.article;
        const anchor = representative ?? copies[0];
        const expanded = openGroups.has(key);
        for (const copy of copies) {
          const state = expanded ? (desired.get(copy) ?? {}) : { folded: true };
          desired.set(copy, state);
        }

        const noun = threadId ? (copies.length === 1 ? "reply" : "replies") :
          (copies.length === 1 ? "post" : "posts");
        const label = copies.length + " similar " + noun;
        desired.set(anchor, {
          ...desired.get(anchor),
          group: { key, label, expanded, targetedInsult: group.targetedInsult }
        });
      }
    }

    if (!threadId && pickingExample) {
      for (const post of posts) {
        const state = desired.get(post.article);
        if (!state?.folded && !state?.regional) desired.set(post.article, { ...state, example: post });
      }
    }

    apply(desired);
    let folded = 0;
    let flagged = 0;
    let regionalFolded = 0;
    for (const state of desired.values()) {
      if (state.folded && state.regional) regionalFolded += 1;
      else if (state.folded) folded += 1;
      if (state.reason) flagged += 1;
    }
    pageReport = {
      mode: threadId ? "thread" : "feed",
      checked: new Set(posts.map(post => post.id)).size,
      folded,
      flagged,
      regionalFolded,
      picking: !threadId && pickingExample,
      imageReader: settings.ocrEnabled && !threadId
        ? imageReaderUnavailable ? "unavailable" : readingImage ? "reading" : "" : "",
      filtering: shouldFold || (!threadId && (settings.labelBait || settings.regionRules.length > 0))
    };
    if (!threadId && settings.regionRules.some(rule => rule.basis === "author")) {
      pageReport.withKnownLocation = new Set(posts.filter(post =>
        knownAuthorRegion(settings.accountRegions, post.author)
      ).map(post => post.id)).size;
    }
  }

  function apply(desired) {
    for (const [article, marker] of controls) {
      if (desired.has(article) && article.isConnected) continue;
      article.removeAttribute("data-x-repeat-filter-folded");
      marker?.remove();
      controls.delete(article);
    }

    for (const [article, state] of desired) {
      const folded = Boolean(state.folded);
      if (article.hasAttribute("data-x-repeat-filter-folded") !== folded) {
        article.toggleAttribute("data-x-repeat-filter-folded", folded);
      }
      let marker = controls.get(article);
      if (!state.group && !state.reason && !state.regional && !state.example) {
        marker?.remove();
        controls.set(article, null);
        continue;
      }
      if (!marker || marker.parentElement !== article.parentElement) {
        marker?.remove();
        marker = document.createElement("div");
        marker.setAttribute("data-x-repeat-filter-ui", "");
        article.before(marker);
      }
      updateMarker(marker, state);
      controls.set(article, marker);
    }
  }

  function updateMarker(marker, { group, reason, regional, example }) {
    const signature = JSON.stringify([group, reason, regional, example?.id]);
    if (marker.dataset.signature === signature) return;
    marker.dataset.signature = signature;

    const existing = marker.querySelector("button");
    marker.replaceChildren();
    if (group) {
      const button = existing ?? document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-expanded", String(group.expanded));
      button.textContent = (group.expanded ? "Fold " : "Show ") + group.label;
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        if (openGroups.has(group.key)) openGroups.delete(group.key);
        else openGroups.add(group.key);
        render();
        button.focus({ preventScroll: true });
      };
      marker.append(button);
      if (group.targetedInsult) {
        const label = document.createElement("span");
        label.textContent = "Repeated insult";
        marker.append(label);
      }
    }

    if (reason) {
      const label = document.createElement("span");
      label.textContent = "Possible engagement bait";
      label.title = reason;
      marker.append(label);
    }
    if (regional || example) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = regional
        ? (regional.revealed ? "Fold post" : "Show post") + " · " + regional.label
        : "Use as example";
      if (regional) button.setAttribute("aria-expanded", String(regional.revealed));
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        if (example) {
          editExample(example);
          return;
        }
        if (regional.revealed) revealedRegionalPosts.delete(regional.postId);
        else revealedRegionalPosts.add(regional.postId);
        render();
        marker.querySelector("button")?.focus({ preventScroll: true });
      };
      marker.append(button);
    }
  }

  function schedule() {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      render();
    }, 65);
  }

  function relevant(record) {
    const element = record.target.nodeType === Node.ELEMENT_NODE
      ? record.target : record.target.parentElement;
    if (element?.closest(ownedSelector)) return false;
    if (record.type === "childList") {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (nodes.length && nodes.every(node =>
        node.nodeType === Node.ELEMENT_NODE && node.matches(ownedSelector))) return false;
    }
    return location.pathname.endsWith("/about") ||
      !currentColumn?.isConnected || Boolean(currentColumn?.contains(element));
  }

  new MutationObserver(mutations => {
    if (mutations.some(relevant)) schedule();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-selected", "data-testid", "href", "src", "poster"]
  });

  // X can change history without replacing the timeline DOM.
  let lastPath = location.pathname;
  setInterval(() => {
    if (lastPath !== location.pathname) {
      lastPath = location.pathname;
      schedule();
    }
  }, 350);
  addEventListener("popstate", schedule);
  addEventListener("scroll", () => {
    if (settings.ocrEnabled && pageKey === "for-you" && settings.regionRules.length) schedule();
  }, { passive: true });

  extension?.runtime?.onMessage?.addListener((message, _sender, respond) => {
    if (message?.type === "repeat-filter:page-status") {
      const report = feedback ? { ...pageReport, feedbackAvailable: Boolean(feedbackColumn()) } : { ...pageReport };
      respond(report);
    }
    if (message?.type === "repeat-filter:pick-region-example") respond(startPicking());
    if (message?.type === "repeat-filter:open-country-rule") respond(openCountryRule());
    if (message?.type === "repeat-filter:open-feedback") respond(Boolean(feedback?.open()));
    if (message?.type === "repeat-filter:read-about-location") respond(readPublicRegion(message.author));
  });
  globalThis.XRepeatPickRegionExample = startPicking;
  globalThis.XRepeatOpenCountryRule = openCountryRule;

  if (storage) {
    storage.local.get(allDefaults).then(values => {
      settings = { ...allDefaults, ...values };
      schedule();
    }).catch(schedule);
    storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const key of Object.keys(allDefaults)) {
        if (Object.hasOwn(changes, key)) settings[key] = changes[key].newValue ?? allDefaults[key];
      }
      if (changes.ocrEnabled) imageReaderUnavailable = false;
      schedule();
    });
  } else schedule();
})();
