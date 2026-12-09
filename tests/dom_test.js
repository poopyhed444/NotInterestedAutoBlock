import { runInNewContext } from "node:vm";

function matchesPart(element, selector) {
  const tag = selector.match(/^[a-z0-9]+/i)?.[0];
  if (tag && element.tag !== tag) return false;
  for (const [, name, operation, value] of selector.matchAll(/\[([^=\]*]+)(?:(\*?=)"([^"]*)")?\]/g)) {
    const actual = element.getAttribute(name);
    if (actual === null || (operation === "=" && actual !== value) ||
      (operation === "*=" && !actual.includes(value))) return false;
  }
  return true;
}

class Element {
  nodeType = 1;
  children = [];
  attributes = new Map();
  dataset = {};
  parentElement = null;
  text = "";
  constructor(tag, attrs = {}, text = "") {
    this.tag = tag;
    this.attributes = new Map(Object.entries(attrs));
    this.text = text;
  }
  get textContent() { return this.text + this.children.map(node => node.textContent).join(""); }
  set textContent(value) { this.text = value; this.replaceChildren(); }
  get innerText() { return this.textContent; }
  get href() { return this.getAttribute("href"); }
  set href(value) { this.setAttribute("href", value); }
  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get isConnected() {
    return this.tag === "body" || Boolean(this.parentElement?.isConnected);
  }
  append(...nodes) {
    for (const value of nodes) {
      const node = typeof value === "string" ? new Element("span", {}, value) : value;
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  before(node) {
    node.remove();
    node.parentElement = this.parentElement;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 0, node);
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, enabled) {
    if (enabled) this.setAttribute(name, "");
    else this.removeAttribute(name);
  }
  matches(selector) {
    return selector.split(",").some(item => {
      const parts = item.trim().split(/\s+(?![^\[]*\])/u);
      if (!matchesPart(this, parts.pop())) return false;
      let ancestor = this.parentElement;
      for (const part of parts.reverse()) {
        ancestor = ancestor?.closest(part);
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    });
  }
  all() { return this.children.flatMap(element => [element, ...element.all()]); }
  querySelectorAll(selector) { return this.all().filter(element => element.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null;
  }
  contains(node) { return this === node || this.all().includes(node); }
  compareDocumentPosition(other) {
    const nodes = this.closest("body").all();
    return nodes.indexOf(other) > nodes.indexOf(this) ? 4 : 2;
  }
  focus() {}
  click() { this.onclick?.(); }
  dispatchEvent(event) { this.onkeydown?.(event); }
  scrollIntoView() {}
  getClientRects() {
    return this.isConnected && !this.hidden ? [this.getBoundingClientRect()] : [];
  }
  getBoundingClientRect() { return { top: 100, bottom: 350, height: 250 }; }
}

function el(tag, attrs = {}, text = "", children = []) {
  const element = new Element(tag, attrs, text);
  element.append(...children);
  return element;
}

function row(id, text, extra = [], author = "user" + id) {
  return el("div", { "data-testid": "cellInnerDiv" }, "", [
    el("article", { "data-testid": "tweet", id: "post-" + id }, "", [
      el("a", { href: "https://x.com/" + author + "/status/" + id }, "", [el("time", {}, "1h")]),
      el("div", { "data-testid": "tweetText" }, text),
      ...extra
    ])
  ]);
}

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw Error(JSON.stringify({ actual, expected }));
  }
}

Deno.test("feedback scans, verifies the post menu, records acknowledgments, and stops on errors", async () => {
  const forYou = el("button", { role: "tab", "aria-label": "For you timeline", "aria-selected": "true" }, "For you");
  const following = el("button", { role: "tab", "aria-selected": "false" }, "Following");
  const stream = el("section");
  const column = el("main", { "data-testid": "primaryColumn" }, "", [
    el("div", { role: "tablist" }, "", [forYou, following]), stream
  ]);
  const body = el("body", {}, "", [
    el("a", { "data-testid": "AppTabBar_Profile_Link", href: "/viewer" }, "Profile"), column
  ]);
  const sent = [];
  let menuCount = 0;
  let fixtureMode = "ready";
  let scrollPosition = 0;
  let virtualTime = 0;
  let receiveMessage;
  let locationReads = [];
  const locationResults = new Map();
  let closedLookups = 0;
  let csv = "";
  const key = "forYouFeedback:viewer";
  const saved = {
    regionRules: [{ id: "india", region: "India", basis: "author", category: "any" }],
    accountRegions: Object.fromEntries(
      ["followed", "quoted", "reposted", "reply", "promoted", "lower", "second", "third"].map(
        user => [user, { region: "India", at: Date.now() }]
      ).concat([["elsewhere", { region: "United States", at: Date.now() }]])
    )
  };
  const clock = (callback, elapsed = 0) => setTimeout(() => {
    virtualTime += elapsed;
    callback();
  }, 0);
  function makeMenu(id, author, article, cell) {
    menuCount++;
    const negative = el("div", { role: "menuitem" }, "Not interested in this post");
    const follow = el("div", { role: "menuitem" }, (id === 1 ? "Unfollow" : "Follow") + " @" + author);
    const report = el("div", { role: "menuitem" }, "Report post");
    const menu = el("div", { "data-testid": "Dropdown" }, "", [
      el("div", { role: "menu" }, "", [negative, follow, report])
    ]);
    menu.children[0].onkeydown = event => {
      if (event.key === "Escape") clock(() => menu.remove());
    };
    follow.onclick = () => sent.push("wrong follow");
    report.onclick = () => sent.push("wrong report");
    negative.onclick = () => {
      sent.push(id);
      menu.remove();
      const receipt = "Thanks. X will use this to make your timeline better.";
      if (fixtureMode === "no-ack" && id === 12) {
        article.querySelector('[data-testid="tweetText"]').textContent = receipt;
        return;
      }
      clock(() => {
        article.hidden = true;
        cell.append(el("span", {}, receipt));
      });
    };
    body.append(menu);
  }
  function makeRow(id, author, extra) {
    const caret = el("button", { "data-testid": "caret" }, "More");
    const cell = row(id, "Test caption", [caret, ...extra], author);
    const [article] = cell.children;
    article.getBoundingClientRect = () => {
      if (!article.isConnected || article.hidden || article.hasAttribute("data-x-repeat-filter-folded")) {
        return { height: 0, top: 0, bottom: 0 };
      }
      const top = stream.children.indexOf(cell) * 180 + 45 - scrollPosition;
      return { height: 170, top, bottom: top + 170 };
    };
    caret.onclick = () => makeMenu(id, author, article, cell);
    return cell;
  }
  const makeRows = rows => stream.replaceChildren(...rows.map(([id, author, extra = []]) => makeRow(id, author, extra)));
  makeRows([
    [1, "followed"], [2, "elsewhere"],
    [3, "quoted", [el("div", { "data-testid": "quoteTweet" }, "", [el("div", { "data-testid": "tweetText" }, "Quote")])]],
    [4, "reposted", [el("div", { "data-testid": "socialContext" }, "Another account reposted")]],
    [5, "reply", [el("div", { "data-testid": "replyingTo" }, "Replying to another post")]],
    [6, "promoted", [el("span", { "data-testid": "promotedIndicator" }, "Ad")]],
    [50, "unknown"], [11, "lower"]
  ]);
  const host = {
    URL: class extends URL {
      static createObjectURL(blob) { void blob.text().then(value => { csv = value; }); return "blob:test"; }
      static revokeObjectURL() {}
    },
    Blob, crypto, innerHeight: 450,
    get scrollY() { return scrollPosition; },
    window: {
      scrollTo({ top }) { scrollPosition = top; },
      scrollBy({ top }) { scrollPosition = Math.min(scrollPosition + top, stream.children.length * 180); }
    },
    location: { pathname: "/home", href: "https://x.com/home" },
    Node: { ELEMENT_NODE: 1 },
    navigator: { locks: { request: async (_, options, callback) => (callback ?? options)({}) } },
    performance: { now: () => virtualTime },
    KeyboardEvent: class { constructor(_, value) { Object.assign(this, value); } },
    getComputedStyle: () => ({ visibility: "visible" }),
    setTimeout: clock, setInterval() {}, addEventListener() {},
    MutationObserver: class { observe() {} },
    document: {
      body, hidden: false,
      querySelector: selector => body.querySelector(selector),
      querySelectorAll: selector => body.querySelectorAll(selector),
      createElement(tag) {
        const node = el(tag);
        // Materialize the panel's controls and attributes from its static HTML.
        if (tag === "section") Object.defineProperty(node, "innerHTML", {
          set(markup) {
            for (const [, type, name] of markup.matchAll(/<(\w+) data-(\w+)/gu)) {
              const control = el(type, { ["data-" + name]: "" });
              control.value = name === "limit" ? "1" : "";
              node.append(control);
            }
            if (markup.includes("<datalist")) node.append(el("datalist"));
            for (const [, name] of markup.matchAll(/<button type="button" data-(\w+)/gu)) {
              node.append(el("button", { ["data-" + name]: "" }));
            }
          }
        });
        return node;
      }
    },
    browser: {
      runtime: {
        onMessage: { addListener: handler => { receiveMessage = handler; } },
        connect() {
          let receiveLocation;
          return {
            onMessage: { addListener: receive => { receiveLocation = receive; } },
            onDisconnect: { addListener() {} },
            postMessage(author) {
              locationReads.push(author);
              clock(() => receiveLocation(locationResults.get(author) ?? (author === "newlabel"
                ? { status: "known", region: "India" }
                : { status: "label not read" })));
            },
            disconnect() { closedLookups++; }
          };
        }
      },
      storage: {
        local: {
          get: async defaults => Object.fromEntries(Object.entries(defaults).map(
            ([field, value]) => [field, structuredClone(saved[field] ?? value)]
          )),
          set: async values => {
            Object.assign(saved, structuredClone(values));
            if (fixtureMode === "navigate" && values[key]?.some(attempt => attempt.id === "14")) {
              forYou.setAttribute("aria-selected", "false");
              following.setAttribute("aria-selected", "true");
            }
          }
        },
        onChanged: { addListener() {} }
      }
    }
  };
  runInNewContext(["duplicates.js", "regions.js", "feedback.js", "content.js"]
    .map(name => Deno.readTextFileSync("extension/" + name)).join("\n"), host);
  const message = (type, options = {}) => {
    let response;
    receiveMessage({ type, ...options }, {}, value => { response = value; });
    return response;
  };
  const field = name => body.querySelector("[data-x-repeat-feedback] [data-" + name + "]");
  const status = () => field("status").textContent;
  const counts = () => field("counts").textContent;
  const folded = id => body.querySelector('[id="post-' + id + '"]').hasAttribute("data-x-repeat-filter-folded");
  async function until(condition, detail) {
    const deadline = performance.now() + 1_000;
    while (!condition() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
    if (!condition()) throw Error(detail + " · " + (field("status")?.textContent ?? ""));
  }
  await until(() => message("repeat-filter:page-status")?.mode === "feed", "For You didn’t initialize");
  equal(message("repeat-filter:page-status").feedbackAvailable, true);
  equal(message("repeat-filter:open-feedback"), true);
  equal([field("region").value, folded(1)], ["India", true]);
  field("sample").click();
  await until(() => counts().includes("2 India matches"), "Sample failed to scroll to the lower post");
  equal([sent, menuCount, folded(1), scrollPosition > 0], [[], 0, false, true]);
  field("stop").click();
  await until(() => status() === "Stopped.", "Stop did not finish the sample");
  equal(folded(1), true);

  field("send").click();
  await until(() => status() === "Feedback limit reached.", "Feedback session failed");
  equal(sent, [11]);
  equal(saved[key], [{ id: "11", author: "lower", acknowledged: true }]);
  equal(counts().includes("1 acknowledged"), true);
  field("download").click();
  await until(() => csv.includes("/lower/status/11"), "CSV missing the post URL");
  equal(csv.includes('"Acknowledged"'), true);

  makeRows([[11, "lower"], [12, "second"], [13, "third"]]);
  fixtureMode = "no-ack";
  field("limit").value = "5";
  field("send").click();
  await until(() => status().startsWith("X did not show"), "Unconfirmed action didn’t interrupt the run");
  equal(sent, [11, 12]);
  equal(saved[key][1], { id: "12", author: "second", acknowledged: false });
  equal(counts().includes("1 unconfirmed"), true);

  locationReads = [];
  const priorCloses = closedLookups;
  makeRows([[15, "newlabel"], [16, "unpublished"], [17, "unpublished"]]);
  field("sample").click();
  await until(() => status() === "X stopped loading more posts.", "Location sample did not finish");
  equal(locationReads, ["newlabel", "unpublished"]);
  equal(saved.accountRegions.newlabel.region, "India");
  equal(counts().includes("1 India matches\n1 known locations · 2 unknown"), true);
  equal(counts().includes("%"), false);
  equal(field("reasons").textContent, "No readable location label: 2");
  equal(field("unknowns").querySelectorAll("a").map(link => link.href), ["https://x.com/unpublished/about"]);
  equal(closedLookups, priorCloses + 1);
  equal(sent, [11, 12]);
  field("download").click();
  await until(() => csv.includes("/unpublished/status/16"), "CSV missing unknown row");
  equal(csv.includes('"unpublished","","label not read","","false",""'), true);

  // Cached successes must not hide a broken live reader, and no later unknowns
  // should be requested after the third consecutive failed new lookup.
  locationReads = [];
  makeRows([[20, "badone"], [21, "elsewhere"], [22, "badtwo"], [23, "lower"], [24, "badthree"], [25, "badfour"]]);
  field("sample").click();
  await until(() => status().startsWith("Stopped after 3 consecutive"), "Unreadable pages did not stop lookups");
  equal(locationReads, ["badone", "badtwo", "badthree"]);
  equal(counts().includes("2 known locations · 3 unknown"), true);

  for (const [author, readStatus, expectedMessage] of [
    ["limited", "rate limited", "X reported a rate limit."],
    ["pageerror", "page error", "X showed an error loading account details."],
    ["closedtab", "blocked", "The location tab closed"]
  ]) {
    locationReads = [];
    locationResults.set(author, { status: readStatus });
    makeRows([[30, author], [31, "badfour"]]);
    field("send").click();
    await until(() => status().startsWith(expectedMessage), "X failure was not explained");
    equal(locationReads, [author]);
    equal(counts().includes("0 known locations · 1 unknown"), true);
    equal(sent, [11, 12]);
  }

  locationResults.set("uncertain", { status: "uncertain", region: "India" });
  makeRows([[32, "uncertain"]]);
  field("send").click();
  await until(() => status() === "X stopped loading more posts.", "Uncertain sample did not finish");
  equal(field("reasons").textContent, "X marked the location uncertain: 1");
  equal(counts().includes("0 India matches"), true);
  equal(sent, [11, 12]);

  makeRows([[14, "third"]]);
  fixtureMode = "navigate";
  field("send").click();
  await until(() => status().includes("tab or signed-in account changed"), "Navigation didn’t interrupt the run");
  equal([sent, saved[key].length, message("repeat-filter:open-feedback")], [[11, 12], 2, false]);
});

Deno.test("local feed and thread filtering responds to content, navigation, reveal and settings", async () => {
  const caption = "Breaking footage from downtown shows the same big bridge";
  const stream = el("section", {}, "", [
    row(1, caption), row(2, caption + "!!! 😂"), row(3, "A transit plan was released"),
    row(4, "Like and repost to win a prize.")
  ]);
  const forYou = el("button", { role: "tab", "aria-selected": "true" }, "For you");
  const following = el("button", { role: "tab", "aria-selected": "false" }, "Following");
  const column = el("main", { "data-testid": "primaryColumn" }, "", [
    el("div", { role: "tablist" }, "", [forYou, following]), stream
  ]);
  const body = el("body", {}, "", [column]);
  const timers = [];
  let onMutation;
  let onStorage;
  let onMessage;
  let saveCountry;
  const savedValues = {};
  const imageRequests = [];
  const hosts = {
    URL, crypto, innerHeight: 800,
    location: { pathname: "/home", href: "https://x.com/home" },
    Node: { ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    document: {
      body,
      querySelector: selector => body.querySelector(selector),
      querySelectorAll: selector => body.querySelectorAll(selector),
      createElement: tag => el(tag)
    },
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
    },
    setTimeout: callback => timers.push(callback),
    setInterval: () => {},
    addEventListener: () => {},
    XRepeatRuleEditor: (post, save) => {
      equal(post, null);
      saveCountry = save;
    },
    browser: {
      runtime: {
        onMessage: { addListener: callback => { onMessage = callback; } },
        sendMessage: async message => {
          imageRequests.push(message.source);
          return { text: "t/developersIndia Student ID benefits GitHub Student Pack" };
        }
      },
      storage: {
        local: {
          get: async defaults => ({ ...defaults, ...savedValues }),
          set: async values => {
            Object.assign(savedValues, values);
            onStorage(Object.fromEntries(Object.entries(values).map(([key, value]) =>
              [key, { newValue: value }]
            )), "local");
          }
        },
        onChanged: { addListener: callback => { onStorage = callback; } }
      }
    }
  };
  const run = (script, context) => runInNewContext(
    Deno.readTextFileSync("extension/" + script), context);
  run("duplicates.js", hosts);
  run("regions.js", hosts);
  run("content.js", hosts);
  await Promise.resolve();
  await Promise.resolve();

  const report = () => {
    let value;
    onMessage({ type: "repeat-filter:page-status" }, {}, reply => { value = reply; });
    return value;
  };
  const flush = () => { for (const timer of timers.splice(0)) timer(); };
  const refresh = () => {
    onMutation([{ target: column, type: "childList", addedNodes: [], removedNodes: [] }]);
    flush();
  };
  const post = id => body.all().find(item => item.getAttribute("id") === "post-" + id);
  const hidden = id => post(id).hasAttribute("data-x-repeat-filter-folded");
  const buttons = () => body.querySelectorAll("[data-x-repeat-filter-ui] button");
  const click = button => button.onclick({ preventDefault() {}, stopPropagation() {} });

  refresh();
  equal([hidden(1), hidden(2), hidden(3), body.textContent.includes("Possible engagement bait")], [false, true, false, true]);
  equal(report(), { mode: "feed", checked: 4, folded: 1, flagged: 1, regionalFolded: 0, picking: false, imageReader: "", filtering: true });
  equal(buttons()[0].textContent, "Show 1 similar post");
  click(buttons()[0]);
  equal([hidden(2), buttons()[0].getAttribute("aria-expanded")], [false, "true"]);
  click(buttons()[0]);
  equal(hidden(2), true);
  post(1).parentElement.remove();
  refresh();
  equal([hidden(2), buttons()[0].textContent], [true, "Show 1 similar post"]);
  click(buttons()[0]);
  equal(hidden(2), false);
  click(buttons()[0]);
  forYou.setAttribute("aria-selected", "false");
  following.setAttribute("aria-selected", "true");
  refresh();
  equal([hidden(2), buttons().length], [false, 0]);
  equal(report(), { mode: "other" });
  forYou.setAttribute("aria-selected", "true");
  following.setAttribute("aria-selected", "false");
  stream.append(row(5, caption));
  refresh();
  equal([hidden(2), hidden(5)], [false, true]);


  column.children[0].replaceChildren(
    el("div", {}, "", [el("a", { "aria-selected": "true" }, "Por ti")]),
    el("div", {}, "", [el("a", { "aria-selected": "false" }, "Siguiendo")])
  );
  refresh();
  equal(hidden(5), true);

  const img = el("div", { "data-testid": "tweetPhoto" }, "", [
    el("img", { src: "https://pbs.twimg.com/media/newexample" })
  ]);
  stream.append(row(60, "Students, thank me later!!", [img]), row(61, "Traffic news from r/developersIndia"));
  onStorage({
    regionRules: { newValue: [{
      id: "student-rule", region: "India", basis: "source",
      category: "student-perks", markers: ["r/developersindia"]
    }] },
    ocrEnabled: { newValue: true }
  }, "local");
  flush();
  equal(report().imageReader, "reading");
  await new Promise(resolve => setTimeout(resolve, 0));
  flush();
  equal([hidden(60), hidden(61), report().regionalFolded], [true, false, 1]);
  equal(imageRequests, ["https://pbs.twimg.com/media/newexample"]);
  const showRegionalPost = buttons().find(button => button.textContent.startsWith("Show post"));
  click(showRegionalPost);
  equal([hidden(60), report().regionalFolded], [false, 0]);

  const homeContents = [...column.children];
  hosts.location.pathname = "/user60/about";
  hosts.location.href = "https://x.com/user60/about";
  column.replaceChildren(el("div", {}, "", [
    el("h2", {}, "About this account"),
    el("div", {}, "", [el("span", {}, "Account based in"), el("button", {}, "Info")]),
    el("div", {}, "", [el("span", {}, "India")])
  ]));
  refresh();
  equal(report(), { mode: "other", publicRegion: "India" });
  let locationRead;
  onMessage({ type: "repeat-filter:read-about-location", author: "different" }, {},
    value => { locationRead = value; });
  equal(locationRead, { status: "waiting" });
  const warning = el("span", { "aria-label": "This location may not be accurate." });
  column.append(warning);
  onMessage({ type: "repeat-filter:read-about-location", author: "user60" }, {},
    value => { locationRead = value; });
  equal(locationRead, { status: "uncertain" });
  warning.remove();
  const readLocation = () => {
    onMessage({ type: "repeat-filter:read-about-location", author: "user60" }, {},
      value => { locationRead = value; });
    return locationRead;
  };
  const aboutContents = [...column.children];
  const loading = el("div", { role: "progressbar" });
  column.append(loading);
  equal(readLocation(), { status: "waiting" });
  loading.remove();
  const pageError = el("span", {}, "Something went wrong. Try reloading.");
  column.append(pageError);
  equal(readLocation(), { status: "page error" });
  pageError.textContent = "Rate limit exceeded";
  equal(readLocation(), { status: "rate limited" });
  pageError.remove();
  column.replaceChildren(el("h2", {}, "About this account"));
  equal(readLocation(), { status: "label not read" });
  column.replaceChildren(...aboutContents);
  const description = el("div", { "data-testid": "UserDescription" }, "", [
    el("span", {}, "Something went wrong. I write about software.")
  ]);
  column.append(description);
  equal(readLocation(), { status: "known", region: "India" });
  description.remove();
  await new Promise(resolve => setTimeout(resolve, 0));
  flush();
  equal(savedValues.accountRegions.user60.region, "India");

  hosts.location.pathname = "/home";
  hosts.location.href = "https://x.com/home";
  column.replaceChildren(...homeContents);
  refresh();
  let countryDialog;
  onMessage({ type: "repeat-filter:open-country-rule" }, {}, value => { countryDialog = value; });
  equal(countryDialog, true);
  const plainPost = row(62, "An unrelated image-free post by the same account", [], "user60");
  stream.append(plainPost);
  refresh();
  await saveCountry(hosts.XRepeatRegions.makeRule({ region: "India", basis: "author", category: "any" }));
  equal([hidden(60), hidden(61), hidden(62), report().withKnownLocation, report().regionalFolded],
    [true, false, true, 2, 2]);

  hosts.location.pathname = "/writer/status/100";
  hosts.location.href = "https://x.com/writer/status/100";
  const insult = "You are a complete clown";
  const nested = el("div", { "data-testid": "replyingTo" }, "", [
    el("a", { href: "https://x.com/user102/status/102" }, "Parent")
  ]);
  column.replaceChildren(el("section", {}, "", [
    row(99, insult), row(100, "Root discussion", [], "writer"),
    row(101, "@writer " + insult), row(102, "@writer " + insult + "!!!"),
    row(103, "@writer You're a complete clown."),
    row(104, "Your sample only covers weekend trains, which could explain the difference."),
    row(105, insult, [nested]), el("div", { role: "heading" }, "Discover more"),
    row(106, insult), row(107, insult)
  ]));
  refresh();
  equal([99, 100, 101, 102, 103, 104, 105, 106, 107].map(hidden),
    [false, false, false, true, true, false, false, false, false]);
  equal([buttons()[0].textContent, body.textContent.includes("Repeated insult")],
    ["Show 2 similar replies", true]);
  equal(report(), { mode: "thread", checked: 5, folded: 2, flagged: 0, regionalFolded: 0, picking: false, imageReader: "", filtering: true });

  onStorage({ foldReplies: { newValue: false } }, "local");
  flush();
  equal([hidden(102), hidden(103), buttons().length], [false, false, 0]);
  equal(report(), { mode: "thread", checked: 5, folded: 0, flagged: 0, regionalFolded: 0, picking: false, imageReader: "", filtering: false });
  onStorage({ foldReplies: { newValue: true } }, "local");
  flush();
  equal([hidden(102), hidden(103)], [true, true]);
  onStorage({ enabled: { newValue: false } }, "local");
  flush();
  equal(report(), { mode: "paused" });
});
