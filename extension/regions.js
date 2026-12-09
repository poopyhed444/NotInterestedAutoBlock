(() => {
  "use strict";

  const CAP = 5000;
  const MAX_RULES = 30;
  const ACCOUNT_AGE = 30 * 24 * 60 * 60 * 1000;
  const storageDefaults = { regionRules: [], accountRegions: {}, ocrEnabled: false };

  function clean(text) {
    return String(text ?? "").normalize("NFKC").replace(/[\u200B-\u200F\uFEFF]/gu, "")
      .toLowerCase().replace(/\s+/gu, " ").trim();
  }

  function chunks(value) {
    return [...new Set(String(value ?? "").split(/[,;\n]+/u).map(clean).filter(term =>
      term.length >= 3 && term.length <= 100
    ))].slice(0, 12);
  }

  function contains(text, phrase) {
    let index = text.indexOf(phrase);
    while (index >= 0) {
      if (!/[\p{L}\p{N}_]/u.test(text[index - 1] ?? "") &&
          !/[\p{L}\p{N}_]/u.test(text[index + phrase.length] ?? "")) return true;
      index = text.indexOf(phrase, index + phrase.length);
    }
    return false;
  }

  function isStudent(text) {
    return /\b(?:students?|college|university|undergrads?|education plan|\.edu)\b/u.test(text);
  }

  function isStudentPerks(text, hasImage) {
    if (!isStudent(text)) return false;
    const terms = [
      /\b(?:benefits|perks|deals|discounts?|freebies|student pricing)\b/u,
      /\b(?:free (?:for|with|software|subscriptions?)|credits?|fee waivers?)\b/u,
      /\b(?:github student|education plan|student (?:id|pack|offer)|academic license)\b/u
    ];
    const signals = terms.filter(pattern => pattern.test(text)).length;
    const hook = /\b(?:thank me later|save this|bookmark this|every student|students? take note)\b/u.test(text);
    return signals >= 2 || (hasImage && hook);
  }

  function makeRule(input) {
    const region = String(input.region ?? "").trim().slice(0, 60);
    const basis = input.basis === "author" ? "author" : "source";
    const category = input.category === "any" && basis === "author" ? "any" :
      input.category === "phrases" ? "phrases" : "student-perks";
    const terms = chunks(input.terms);
    const markers = chunks(input.markers);
    if (!region) throw Error("Enter a country or region.");
    if (basis === "source" && markers.length === 0) throw Error("Enter a source marker from the post, such as r/developersIndia.");
    if (category === "phrases" && terms.length < 2) throw Error("Enter at least two different phrases that describe the pattern.");
    return {
      id: crypto.randomUUID(), region, basis, category, terms, markers,
      exampleId: input.exampleId, exampleImages: input.exampleImages ?? []
    };
  }

  function contentMatches(rule, text, hasImage) {
    if (rule.category === "any") return true;
    return rule.category === "student-perks"
      ? isStudentPerks(text, hasImage)
      : rule.terms.every(phrase => contains(text, phrase));
  }

  function rememberRegion(regions, author, region, now = Date.now()) {
    const handle = clean(author);
    const value = String(region ?? "").trim();
    if (!/^[a-z0-9_]{1,15}$/u.test(handle) || !value || value.length > 60) return regions;
    const current = regions[handle];
    if (current?.region === value && now - current.at < 60 * 60 * 1000) return regions;
    const entries = Object.entries(regions).filter(([key, record]) =>
      key !== handle && now - record.at < ACCOUNT_AGE
    );
    entries.push([handle, { region: value, at: now }]);
    return Object.fromEntries(entries.slice(-CAP));
  }

  function mergeLocationBackup(regions, backup, now = Date.now()) {
    if (!Array.isArray(backup?.cache)) throw Error("Choose a JSON backup from X-Posed’s Export Data command.");
    const fresh = new Map(Object.entries(regions).filter(([, record]) =>
      record && Number.isFinite(record.at) && now - record.at < ACCOUNT_AGE
    ));
    const added = new Set();
    for (const entry of backup.cache) {
      if (typeof entry?.screenName !== "string" || typeof entry.location !== "string" ||
          entry.locationAccurate === false || !Number.isFinite(entry.timestamp)) continue;
      const handle = clean(entry.screenName);
      const label = entry.location.trim();
      if (!/^[a-z0-9_]{1,15}$/u.test(handle) || !label || label.length > 60 ||
          entry.timestamp > now || now - entry.timestamp >= ACCOUNT_AGE ||
          (fresh.get(handle)?.at ?? 0) >= entry.timestamp) continue;
      fresh.set(handle, { region: label, at: entry.timestamp });
      added.add(handle);
    }
    if (!added.size) return { regions, imported: 0 };
    const retained = [...fresh.entries()].sort((left, right) => left[1].at - right[1].at).slice(-CAP);
    return {
      regions: Object.fromEntries(retained),
      imported: retained.filter(([handle]) => added.has(handle)).length
    };
  }

  function knownAuthorRegion(regions, author, now = Date.now()) {
    if (!Object.hasOwn(regions, author)) return "";
    const record = regions[author];
    return now - record.at < ACCOUNT_AGE ? record.region : "";
  }

  function authorMatches(rule, post, regions, now) {
    return clean(knownAuthorRegion(regions, post.author, now)) === clean(rule.region);
  }

  function sourceMatches(marker, origin, recognized) {
    if (contains(origin, marker) || contains(recognized, marker)) return true;
    const subreddit = /^r\/([a-z0-9_]{8,32})$/u.exec(marker);
    if (!subreddit) return false;
    // Preserve the exact community name when OCR misreads the small "r/" prefix.
    return ["t/", "f/"].some(prefix => contains(recognized, prefix + subreddit[1]));
  }

  function findRule(post, rules, regions, imageText = "", now = Date.now()) {
    const content = clean([post.ownText, post.imageAlt, imageText].filter(Boolean).join(" "));
    const origin = clean([post.ownText, post.sourceLinks, post.imageAlt].filter(Boolean).join(" "));
    const recognized = clean(imageText);
    return rules.find(rule => {
      if (rule.basis === "source" && rule.exampleId === post.id) return true;
      if (rule.basis === "author" && !authorMatches(rule, post, regions, now)) return false;
      if (!contentMatches(rule, content, post.imageUrls.length > 0)) return false;
      return rule.basis === "author" || rule.markers.some(marker => sourceMatches(marker, origin, recognized)) ||
        (rule.exampleImages?.length > 0 && rule.exampleImages.every(key => post.imageKeys.includes(key)));
    });
  }

  function mayNeedImages(post, rules, regions, now = Date.now()) {
    if (post.imageUrls.length === 0) return false;
    const text = clean([post.ownText, post.imageAlt].filter(Boolean).join(" "));
    return rules.some(rule => {
      if (rule.category === "any") return false;
      if (rule.basis === "author" && !authorMatches(rule, post, regions, now)) return false;
      // Prioritize short captions and posts with some indication of the selected format.
      return text.length <= 160 || (rule.category === "student-perks"
        ? isStudent(text)
        : rule.terms.some(term => contains(text, term)));
    });
  }

  function ruleName(rule) {
    if (rule.category === "any") return rule.region + " · any post";
    return rule.region + " · " + (rule.category === "student-perks" ? "student perks" : rule.terms.join(" + "));
  }

  globalThis.XRepeatRegions = Object.freeze({
    storageDefaults, MAX_RULES, makeRule, rememberRegion, knownAuthorRegion, mergeLocationBackup,
    findRule, mayNeedImages, ruleName, isStudent, normalizeRegion: clean
  });
})();
