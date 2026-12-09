import "../extension/regions.js";

const { makeRule, findRule, rememberRegion } = globalThis.XRepeatRegions;
const sample = {
  id: "new",
  author: "newauthor",
  ownText: "Students, thank me later!!",
  imageAlt: "",
  sourceLinks: "",
  imageUrls: ["https://pbs.twimg.com/media/screenshot"],
  imageKeys: ["photo:screenshot"]
};
const source = makeRule({
  region: "India",
  basis: "source",
  category: "student-perks",
  markers: "r/developersIndia",
  exampleId: "sample",
  exampleImages: ["photo:original-a", "photo:original-b"]
});
const author = makeRule({ region: "India", basis: "author", category: "student-perks" });
const at = Date.now();

function expect(actual, expected) {
  if (actual !== expected) throw Error(JSON.stringify({ actual, expected }));
}

Deno.test("seed is folded and a different author's roundup matches from image text", () => {
  expect(findRule({ ...sample, id: "sample" }, [source], {}), source);
  expect(findRule(sample, [source], {}, "r/developersIndia   Student ID benefits   GitHub Student Pack"), source);
  expect(findRule(sample, [source], {}, "t/developersIndia Student ID benefits GitHub Student Pack"), source);
  expect(findRule(sample, [source], {}, "r/developersIndiantic Student ID benefits GitHub Student Pack"), undefined);
});

Deno.test("content and regional evidence from the same post are required", () => {
  expect(findRule(sample, [source], {}), undefined);
  expect(findRule({ ...sample, ownText: "Road safety" }, [source], {}, "r/developersIndia Infrastructure report"), undefined);
  expect(findRule({ ...sample, author: "same" }, [author], {}), undefined);
  const regions = rememberRegion({}, "same", "India", at);
  expect(findRule({ ...sample, author: "same" }, [author], regions, "", at), author);
  expect(findRule({ ...sample, author: "same", ownText: "Here is a network engineering tutorial" }, [author], regions, "", at), undefined);
  expect(findRule({ ...sample, author: "same" }, [author], regions, "", at + 31 * 86400000), undefined);
});

Deno.test("a complete shared image set from a source example can match", () => {
  expect(findRule({ ...sample, imageKeys: ["photo:original-b", "photo:original-a"] }, [source], {}), source);
  expect(findRule({ ...sample, imageKeys: ["photo:original-a"] }, [source], {}), undefined);
});

Deno.test("custom rules require all terms and a source marker", () => {
  const custom = makeRule({
    region: "India", basis: "source", category: "phrases",
    terms: "software discounts, student perks", markers: "reddit.com/r/developersindia"
  });
  const post = { ...sample, sourceLinks: "https://reddit.com/r/developersIndia/comments/123" };
  expect(findRule({ ...post, ownText: "Trying new software discounts" }, [custom], {}), undefined);
  expect(findRule({ ...post, ownText: "Software discounts and student perks" }, [custom], {}), custom);
});

Deno.test("account-location-only rules match observed labels without scanning content", () => {
  const rule = makeRule({ region: "India", basis: "author", category: "any" });
  const post = { ...sample, ownText: "", id: "image-alone", author: "example" };
  expect(rule.category, "any");
  expect(findRule(post, [rule], {}, "", at), undefined);
  expect(findRule({ ...post, id: "seed" }, [{ ...rule, exampleId: "seed" }], {}, "", at), undefined);
  const observed = rememberRegion({}, "example", "India", at);
  const broader = rememberRegion({}, "example", "South Asia", at);
  expect(findRule(post, [rule], observed, "", at), rule);
  expect(findRule(post, [rule], broader, "", at), undefined);
  expect(globalThis.XRepeatRegions.mayNeedImages(post, [rule], observed, at), false);
  expect(findRule(post, [rule], observed, "", at + 31 * 86400000), undefined);
});

Deno.test("content-source rules cannot match an entire country without a content category", () => {
  const rule = makeRule({ region: "India", basis: "source", category: "any", markers: "r/developersIndia" });
  const post = { ...sample, ownText: "A system design discussion on r/developersIndia" };
  expect(findRule(post, [rule], {}, "", at), undefined);
});

Deno.test("import uses the original observation dates and ignores unreliable or older locations", () => {
  const existing = rememberRegion({}, "alreadyseen", "South Asia", at - 1000);
  const backup = {
    exportFormat: "2.2",
    headers: { authorization: "ignored" },
    cache: [
      { screenName: "NewAuthor", location: "India", timestamp: at - 3000, locationAccurate: true },
      { screenName: "NEWAUTHOR", location: "India", timestamp: at - 2500 },
      { screenName: "alreadyseen", location: "India", timestamp: at - 3000 },
      { screenName: "oldauthor", location: "India", timestamp: at - 31 * 86400000 },
      { screenName: "flagged", location: "India", timestamp: at - 2000, locationAccurate: false },
      { screenName: "future", location: "India", timestamp: at + 2000 },
      { screenName: "deviceonly", timestamp: at - 1000, source: "India App Store" }
    ]
  };
  const { mergeLocationBackup } = globalThis.XRepeatRegions;
  const result = mergeLocationBackup(existing, backup, at);
  expect(result.imported, 1);
  expect(JSON.stringify(result.regions.newauthor), JSON.stringify({ region: "India", at: at - 2500 }));
  expect(result.regions.alreadyseen.region, "South Asia");
  expect(Object.keys(result.regions).length, 2);
  const rule = makeRule({ region: "India", basis: "author", category: "any" });
  expect(findRule(sample, [rule], result.regions, "", at), rule);
  expect(mergeLocationBackup(result.regions, backup, at).imported, 0);
});
