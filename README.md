# X Repeat Filter

A local browser filter for x.com. It folds repeated posts in **For You**, folds repeated replies in conversations, and labels common English engagement bait. **Show similar posts** or **Show similar replies** reveals the folded items.

[Timeline experiment results](experiment/results.json) · [Experiment notes](experiment/README.md)

## Desktop

1. Download or clone this repository.
2. In Chrome or Arc, open the extensions page, enable **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
3. Reload x.com. Open the extension from the browser toolbar to toggle post folding, reply folding, and bait labels.

The toolbar popup shows **Scanning For You** or **Scanning replies** with counts for the current page. A positive **checked** count confirms that the extension is reading posts. **0 folded** means no duplicates are folded in the currently loaded set. When a group folds, open **Show similar posts** or **Show similar replies** to see it.

## Test For You feedback

1. Sign in on desktop x.com and open **Home → For You**. If you use X-Posed at the same time, set its matching posts to **Highlight** so they stay visible for sampling.
2. Open **For You feedback** in the toolbar popup and enter the exact country or region from X. **Record sample** scrolls from the top and counts up to 100 distinct original posts with identifiable authors and menus. It checks missing labels through X’s **About this account** pages in one background tab, which closes when the session ends. The scan reports matching and unknown locations and temporarily reveals posts folded by X Repeat Filter. Save the session CSV before you start another session.
3. Leave **Feedback per run** at **1 post**, click **Send feedback**, and keep the X tab visible. The extension scrolls and selects **Not interested in this post** on a country match when the English post menu shows that you can follow the author. **Acknowledged** means the extension saw X’s confirmation on the page. **Unconfirmed** means it could not verify the response. Once the one-post run works in your browser, choose five or ten posts for a longer run. **Stop** ends the session.
4. Record the same number of original posts from the top of your native iPhone For You feed at a similar time of day before and after several desktop sessions. Check each author’s **Account based in** label and count unknowns separately. Compare matching posts per 100, especially from authors absent from your feedback logs. The desktop CSV also records earlier acknowledgments by the extension so you can compare desktop samples.

Each run stops at its feedback limit, after checking 100 eligible posts, or when the feed stalls or the time limit is reached. A run uses at most one post per author, and records attempted posts locally under the signed-in handle to avoid retrying them. Feedback can influence X’s ranking across devices. The change in your native iPhone feed is the experiment’s outcome. See [X’s explanation of recommendation feedback](https://help.x.com/en/rules-and-policies/recommendations#providing-feedback-on-recommended-content-in-home).

The CSV’s location status shows whether a label came from your saved locations, was read during the run, was missing or marked uncertain by X, or could not be read. Importing an existing X-Posed backup can speed up sessions. Use **Record sample** for before-and-after measurements so the sample uses the same process each time.

**Unknown locations:** expand **Why locations are unknown** for a reason breakdown and links to check up to three unknown authors on X. The panel separates known and unknown posts; it does not display a country percentage over unresolved locations. Unknown rows have an empty `matches` field in the CSV. `label not read` means the extension could not extract a location, not proof that X has none. `page timeout`, `page error`, `rate limited`, and `uncertain` identify different outcomes. Earlier versions called an unreadable label `not shown`.

Version 0.3.2 waits the full eight seconds for a missing label before moving on, without reloading the page. It stops on a recognized X page error or rate-limit message, or after three consecutive unreadable lookups, to avoid running through more accounts while the reader may be failing. Saved locations do not count as successful new lookups for this check. X errors with different text may still require a manual check; these changes do not establish why a previous run failed.

X prohibits scripting its website and says automated activity can lead to account suspension. [X automation rules](https://help.x.com/en/rules-and-policies/x-automation#ground-rules)

## Hide a content pattern by region

For a rule that applies to **any post** from a known account location, open For You and click **Add country rule** in the popup. Enter the exact location label X shows, such as **India**. The rule does not require a reference post, keywords, or screenshot reading. Visit an author's **About this account** page by clicking the join date on their profile. The extension remembers the displayed **Account based in** label for 30 days. The For You popup reports how many loaded posts have known locations. Unseen or expired labels and broader region labels that differ from the rule stay visible.

If you already have a location cache from [X-Posed](https://github.com/xaitax/x-account-location-device#statistics-and-sharing), use **Settings → Data & Cache → Export Data** there. Then choose **Import saved account locations** in X Repeat Filter and select the JSON backup. The import reads only account handles, location labels, dates, and uncertainty flags. It skips old or flagged entries, retains up to 5,000 recent labels, and uses the original observation dates. It works with any existing country or author-location rule. The Tampermonkey menu offers the same import.

1. While viewing For You, open the extension popup and click **Add rule from a post**. Close the popup and click **Use as example** above the post.
2. Choose how to match the region. For the student-benefit screenshots sourced from r/developersIndia, use **Source shown in the post or image**, set the region to **India**, enter **r/developersIndia**, and choose **Student perks and discount roundups**. On desktop Chrome or Arc, enable **Read screenshot text on this device** in the extension popup and allow access to X's image host.
3. Save the rule. The example folds immediately. Future matches must have both the content pattern and regional evidence. Use **Show post** to reveal a match, or **Remove** in the popup to delete a rule.

Source rules read the visible caption, links, and image descriptions. They can also recognize the exact set of images from the example. On desktop Chromium, the optional screenshot reader checks nearby X-hosted images using a bundled English OCR model. It reads images from X's public image host without signing in to it and processes them on your device. Text it reads stays in memory for the current tab. The phone userscript and Firefox build use the visible page evidence and exact image references. The country label is never inferred from the author’s name, avatar, or language.

Choose **Author’s public “Account based in” label** in the example editor to match where the author is based. **Any post** is the default, and the menu also lets you narrow the rule to a content pattern. The link to the author's About this account page lets the extension read and remember their public location without assuming the country typed into the rule is where they are based.

For Firefox desktop testing, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `extension/manifest.json`. Firefox removes temporary add-ons on restart.

## Phone browsers

Run `python3 scripts/build.py` to generate `dist/x-repeat-filter.user.js` and the packaged desktop extension. Use the generated userscript with a userscript manager. Tampermonkey is available for [Safari on iPhone/iPad](https://apps.apple.com/us/app/tampermonkey/id6738342400) and [Firefox for Android](https://addons.mozilla.org/en-US/android/addon/tampermonkey/).

1. Enable the manager in your phone browser and allow it on x.com.
2. Open the manager's dashboard, choose **Create a new script**, paste the entire contents of `x-repeat-filter.user.js` over the template, and save it.
3. Open or reload x.com in that browser. The mobile script starts with all filters on. Use the manager to pause or remove it. To add or remove a regional rule, open Tampermonkey’s commands on x.com.

## Matching and scope

- For You groups repeated captions and lightly edited variants. The same already-rendered X media can also match when its caption matches. Differing numbers and common negations prevent a near match. Quoted posts and truncated excerpts are excluded from duplicate matching.
- Thread replies need matching text from three distinct accounts. The filter groups by the reply parent when the page exposes it and otherwise groups within the visible thread. The original post stays visible. A short list of English personal-insult phrases can label a duplicate group.
- Engagement bait labels flag obvious patterns such as “repost to win.”
- Detection works across up to 300 recently encountered items in the current feed or conversation. It uses the text and media references already rendered in the tab. It has no archive for checking the age of videos and cannot reliably match independent reuploads with different captions.
- For You feedback uses X’s visible post menu. With screenshot reading enabled, the extension also requests eligible images already listed on x.com. The extension stores settings, rules, account locations, and For You feedback history in your browser. The mobile userscript provides the browser display filters.

The matching and page integration were checked with simulated feeds. The signed-in X interface and mobile installations still need a live check.

The desktop image reader bundles [Tesseract.js 7.0.0](https://github.com/naptha/tesseract.js), its WebAssembly core, and [tessdata_fast 4.1.0 English data](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0). Licenses are included in the OCR folder.

## Development

Run `deno test --allow-read=extension tests/` from the repository root. Run `python3 scripts/build.py` to create the ZIP and the mobile userscript in `dist/`.
