(() => {
  "use strict";

  const defaults = Object.freeze({
    enabled: true,
    foldPosts: true,
    foldReplies: true,
    labelBait: true
  });

  const leadingMentions = /^(?:@[a-z0-9_]{1,15}\s+)+/i;
  const longScripts = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
  const negationOrNumber = /\b(?:no|not|never|none|false|wrong|without|neither|nobody|nothing|can't|won't|don't|doesn't|isn't|aren't|didn't|nunca|jamás|sin|pas|jamais|sans|nicht|kein|nie|ohne)\b|\p{N}+(?:[.,]\p{N}+)*/gu;
  const insult = /^(?:(?:you are|youre|ur|what a|this guy is|this person is)\s+(?:(?:an?|such an?|a complete|a total)\s+)?(?:idiot|moron|clown|loser|imbecile|dumbass|fraud)\b|(?:idiot|moron|clown|loser|dumbass|shut up)[.! ]*$)/u;

  function normalize(text, reply = false) {
    let value = text.normalize("NFKC").toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
      .replace(/\s+/gu, " ").trim();
    if (reply) value = value.replace(leadingMentions, "");
    return value
      .replace(/\byou're\b/g, "you are")
      .replace(/(?:[!?.,…\s]|\p{Extended_Pictographic}|\uFE0F)+$/gu, "")
      .trim();
  }

  function eligibleText(text, reply) {
    if (reply) return text.length >= 4 && /\p{L}/u.test(text);
    if (longScripts.test(text)) return text.length >= 14;
    return text.length >= 28 && text.split(/\s+/u).length >= 5;
  }

  function bigrams(text) {
    const pairs = new Set();
    for (let index = 0; index < text.length - 1; index += 1) {
      pairs.add(text.slice(index, index + 2));
    }
    return pairs;
  }

  function closeEditDistance(left, right, limit) {
    let previous = new Uint16Array(right.length + 1);
    let current = new Uint16Array(right.length + 1);
    for (let col = 0; col <= right.length; col += 1) previous[col] = col;
    for (let row = 1; row <= left.length; row += 1) {
      const start = Math.max(1, row - limit);
      const end = Math.min(right.length, row + limit);
      current[0] = row;
      if (start > 1) current[start - 1] = limit + 1;
      let best = limit + 1;
      for (let col = start; col <= end; col += 1) {
        current[col] = Math.min(
          previous[col] + 1,
          current[col - 1] + 1,
          previous[col - 1] + Number(left[row - 1] !== right[col - 1])
        );
        best = Math.min(best, current[col]);
      }
      if (best > limit) return false;
      if (end < right.length) current[end + 1] = limit + 1;
      [previous, current] = [current, previous];
    }
    return previous[right.length] <= limit;
  }

  function fingerprint(entry) {
    const value = normalize(entry.text, entry.reply);
    return {
      ...entry,
      normalized: value,
      exactText: eligibleText(value, entry.reply) ? value : "",
      pairs: value.length >= 18 && value.length <= 320 && !longScripts.test(value)
        ? bigrams(value) : null,
      protectedWords: (value.match(negationOrNumber) ?? []).join(" "),
      targetedInsult: entry.reply && insult.test(value)
    };
  }

  function nearMatch(left, right) {
    if (!left.pairs || !right.pairs || left.protectedWords !== right.protectedWords) return false;
    const length = Math.max(left.normalized.length, right.normalized.length);
    const limit = Math.floor(length * (left.reply ? 0.16 : 0.13));
    if (Math.abs(left.normalized.length - right.normalized.length) > limit) return false;

    let overlap = 0;
    for (const pair of left.pairs) {
      if (right.pairs.has(pair)) overlap += 1;
    }
    if (overlap * 2 / (left.pairs.size + right.pairs.size) < 0.7) return false;
    return closeEditDistance(left.normalized, right.normalized, limit);
  }

  function compare(left, right) {
    if (left.exactText && left.exactText === right.exactText) return true;
    if (left.media && left.media === right.media && left.normalized === right.normalized) return true;
    return Boolean(left.exactText && right.exactText && nearMatch(left, right));
  }

  function cluster(entries) {
    const groups = [];
    const byScope = new Map();

    for (const item of entries) {
      const entry = fingerprint(item);
      const scope = entry.parentId ?? "";
      const candidates = byScope.get(scope) ?? [];
      // Comparing against the first item prevents chains of edits from merging unrelated replies.
      let group = candidates.find(({ first }) => compare(first, entry));
      if (!group) {
        group = { first: entry, entries: [], authors: new Set(), targetedInsult: false };
        candidates.push(group);
        byScope.set(scope, candidates);
        groups.push(group);
      }
      group.entries.push(entry);
      if (entry.author) group.authors.add(entry.author);
      group.targetedInsult ||= entry.targetedInsult;
    }

    return groups.filter(group =>
      group.first.reply ? group.authors.size >= 3 : group.entries.length >= 2
    );
  }

  function baitReason(text) {
    const value = normalize(text);
    if (/\b(?:like|repost|retweet|share|follow)\s+(?:and\s+\w+\s+)?to\s+(?:enter|win|qualify)\b/u.test(value)) {
      return "Engagement required to enter";
    }
    if (/\b(?:reply|comment)\s+["']?[a-z0-9_-]{2,20}["']?\s+(?:below\s+)?(?:and\s+)?(?:i(?:'ll| will)\s+(?:send|dm)|to\s+(?:get|receive|unlock))\b/u.test(value)) {
      return "Reply requested for access";
    }
    if (/\b(?:like|repost|retweet)\s+(?:this\s+)?if\s+you\s+agree\b/u.test(value)) {
      return "Asks for engagement";
    }
    return "";
  }

  globalThis.XRepeatFilter = Object.freeze({ defaults, cluster, baitReason });
})();
