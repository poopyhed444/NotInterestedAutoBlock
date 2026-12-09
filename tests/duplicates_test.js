import "../extension/duplicates.js";

const { cluster, baitReason } = globalThis.XRepeatFilter;
const post = (id, text, properties = {}) =>
  ({ id: String(id), author: "handle" + id, parentId: "", text, media: "", reply: false, ...properties });
const reply = (id, text, properties = {}) =>
  post(id, text, { parentId: "root", reply: true, ...properties });

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw Error(JSON.stringify({ actual, expected }));
  }
}

Deno.test("groups identical posts with punctuation and trailing emoji differences", () => {
  const text = "Breaking footage from downtown shows the same big bridge";
  const groups = cluster([post(1, text), post(2, text.toUpperCase() + "!!! 😂")]);
  equal(groups.map(group => group.entries.map(entry => entry.id)), [["1", "2"]]);
});

Deno.test("light edits match without merging different claims", () => {
  const text = "Breaking footage from downtown shows the same big bridge";
  const groups = cluster([
    post(1, text), post(2, "Breaking video from downtown shows the same big bridge"),
    post(3, "Breaking footage from downtown does not show the same big bridge"),
    post(4, text + " in 2021"), post(5, text + " in 2023")
  ]);
  equal(groups.map(group => group.entries.map(entry => entry.id)), [["1", "2"]]);
});

Deno.test("three distinct authors can trigger folding of targeted near-duplicate insults", () => {
  const groups = cluster([
    reply(1, "@example You are a complete clown!!"),
    reply(2, "@example You're a complete clown. 😂"),
    reply(3, "@example You are a complete clown lol"),
    reply(4, "I think the chart uses the wrong denominator."),
    reply(5, "You are not a complete clown."),
    reply(6, "You are a complete clown.", { parentId: "different-parent" })
  ]);
  equal(groups.map(group => [group.targetedInsult, group.entries.map(entry => entry.id)]), [[true, ["1", "2", "3"]]]);
});

Deno.test("one author and two authors do not meet the reply threshold", () => {
  const text = "You are a complete clown";
  equal(cluster([reply(1, text), reply(2, text), reply(3, text, { author: "handle2" })]), []);
});

Deno.test("different dates and non-copy criticism each rank independently", () => {
  const groups = cluster([
    reply(1, "The article first appeared around March 25, 2022"),
    reply(2, "The article first appeared around March 25, 2023"),
    reply(3, "The article first appeared around March 25, 2024"),
    reply(4, "The sample was self-selected and the confidence interval is missing.")
  ]);
  equal(groups.length, 0);
});

Deno.test("recognizes exact non-Latin text and preserves distinct parent branches", () => {
  const text = "これは同じ文章が繰り返されているテストです。";
  equal(cluster([reply(1, text), reply(2, text), reply(3, text)]).length, 1);
  equal(cluster([reply(1, text), reply(2, text), reply(3, text, { parentId: "other" })]).length, 0);
});

Deno.test("same observed media can fold with an identical short caption", () => {
  const media = "photo:abcdef";
  const groups = cluster([
    post(1, "Wow", { media }), post(2, "WOW!", { media }),
    post(3, "This is archival footage from six years ago", { media }),
    post(4, "Wow", { media: "photo:other" })
  ]);
  equal(groups.map(group => group.entries.map(entry => entry.id)), [["1", "2"]]);
});

Deno.test("flags explicit bait examples and leaves ordinary disagreement alone", () => {
  equal(Boolean(baitReason("Like and repost to win a prize")), true);
  equal(Boolean(baitReason('Reply "GUIDE" and I’ll send you the file')), true);
  equal(Boolean(baitReason("Like if you agree!")), true);
  equal(baitReason("I disagree with this coverage. Here's the source data."), "");
});
