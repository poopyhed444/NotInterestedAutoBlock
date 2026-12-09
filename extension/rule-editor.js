(() => {
  "use strict";

  function editRule(post, save, knownRegion = "") {
    document.querySelector("dialog[data-x-repeat-rule-dialog]")?.close();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-x-repeat-rule-dialog", "");
    dialog.setAttribute("aria-labelledby", "x-repeat-rule-title");
    dialog.innerHTML = '<form>' +
      '<h2 id="x-repeat-rule-title">Hide similar posts by region</h2>' +
      '<p class="x-repeat-example"></p>' +
      '<label>Country or region<input name="region" placeholder="India" maxlength="60" required></label>' +
      '<label data-basis-field>Match region using<select name="basis">' +
        '<option value="source">Source shown in the post or image</option>' +
        '<option value="author">Author’s public “Account based in” label</option>' +
      '</select></label>' +
      '<label data-source-field>Source markers<input name="markers" placeholder="r/developersIndia" maxlength="640">' +
        '<small>Enter a source you want to match. Use commas for alternatives.</small></label>' +
      '<p data-author-help hidden></p>' +
      '<label data-category-field>Content to match<select name="category">' +
        '<option value="any">Any post</option>' +
        '<option value="student-perks">Student perks and discount roundups</option>' +
        '<option value="phrases">Custom phrases</option>' +
      '</select></label>' +
      '<label data-phrases-field>Required phrases<input name="terms" placeholder="student perks, software discounts" maxlength="640">' +
        '<small>Enter two or more comma-separated phrases. All must match.</small></label>' +
      '<p class="x-repeat-rule-status" role="status"></p>' +
      '<div class="x-repeat-rule-actions"><button type="button" class="x-repeat-cancel">Cancel</button>' +
        '<button type="submit">Save rule</button></div></form>';

    const form = dialog.querySelector("form");
    const fields = form.elements;
    const example = dialog.querySelector(".x-repeat-example");
    const authorHelp = dialog.querySelector("[data-author-help]");
    const suggested = post && globalThis.XRepeatRegions.isStudent(post.ownText.toLowerCase())
      ? "student-perks" : "phrases";
    example.textContent = post ? (post.ownText || "Image post").slice(0, 180) : "";
    if (post) {
      authorHelp.textContent = "Enter the label shown in this author’s About this account panel. ";
      if (post.author) {
        const link = document.createElement("a");
        link.href = "https://x.com/" + encodeURIComponent(post.author) + "/about";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Check @" + post.author + " on X";
        authorHelp.append(link);
      }
    } else {
      dialog.querySelector("#x-repeat-rule-title").textContent = "Hide posts by account location";
      dialog.querySelector("[data-basis-field]").hidden = true;
      dialog.querySelector("[data-category-field]").hidden = true;
      authorHelp.textContent = "Use the exact label shown in X’s About this account panel. The rule matches authors whose label this browser has seen.";
    }
    fields.basis.value = post ? "source" : "author";
    fields.category.value = post ? suggested : "any";

    function update() {
      const byAuthor = fields.basis.value === "author";
      fields.category.querySelector('option[value="any"]').hidden = !byAuthor;
      dialog.querySelector("[data-source-field]").hidden = byAuthor;
      authorHelp.hidden = !byAuthor;
      dialog.querySelector("[data-phrases-field]").hidden = fields.category.value !== "phrases";
    }
    fields.basis.disabled = Boolean(post && !post.author);
    fields.basis.addEventListener("change", () => {
      if (fields.basis.value === "author") {
        fields.category.value = "any";
        if (!fields.region.value && knownRegion) fields.region.value = knownRegion;
      } else if (fields.category.value === "any") {
        fields.category.value = suggested;
      }
      update();
    });
    fields.category.addEventListener("change", update);
    dialog.querySelector(".x-repeat-cancel").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const input = Object.fromEntries(new FormData(form));
        const rule = globalThis.XRepeatRegions.makeRule({
          ...input, exampleId: post?.id, exampleImages: post?.imageKeys
        });
        await save(rule);
        dialog.close();
      } catch (error) {
        dialog.querySelector(".x-repeat-rule-status").textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    update();
    document.body.append(dialog);
    dialog.showModal();
  }

  function manageRules(rules, remove) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-x-repeat-rule-dialog", "");
    dialog.setAttribute("aria-labelledby", "x-repeat-manage-title");
    dialog.innerHTML = '<h2 id="x-repeat-manage-title">Content by region</h2><ul></ul>' +
      '<p role="status"></p><button type="button">Close</button>';
    const list = dialog.querySelector("ul");
    const status = dialog.querySelector("[role=status]");
    if (rules.length === 0) status.textContent = "No saved regional rules.";
    for (const rule of rules) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Remove " + globalThis.XRepeatRegions.ruleName(rule);
      button.onclick = async () => {
        try {
          await remove(rule.id);
          item.remove();
          if (!list.children.length) status.textContent = "No saved regional rules.";
        } catch {
          status.textContent = "Couldn’t remove the rule.";
        }
      };
      item.append(button);
      list.append(item);
    }
    dialog.querySelector(":scope > button").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  globalThis.XRepeatRuleEditor = editRule;
  globalThis.XRepeatManageRegionRules = manageRules;
})();
