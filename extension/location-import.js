(() => {
  "use strict";

  async function importFile(file, storage) {
    if (file.size > 20 * 1024 * 1024) throw Error("Choose a backup under 20 MB.");
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      throw Error("The file is not valid JSON.");
    }
    const { accountRegions } = await storage.get({ accountRegions: {} });
    const result = globalThis.XRepeatRegions.mergeLocationBackup(accountRegions, backup);
    if (!result.imported) return "No newer, usable account locations found in this backup.";
    await storage.set({ accountRegions: result.regions });
    return result.imported.toLocaleString() + " account locations imported. They’re ready to use on For You.";
  }

  function connectFileInput(input, status, storage) {
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true;
      status.textContent = "Reading saved locations…";
      try {
        status.textContent = await importFile(file, storage);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        input.disabled = false;
        input.value = "";
      }
    });
  }

  function showImportDialog(storage) {
    document.querySelector("dialog[data-x-repeat-rule-dialog]")?.close();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-x-repeat-rule-dialog", "");
    dialog.setAttribute("aria-labelledby", "x-repeat-import-title");
    dialog.innerHTML = '<h2 id="x-repeat-import-title">Import saved account locations</h2>' +
      '<p>Choose a JSON backup from X-Posed’s Export Data command.</p>' +
      '<label>X-Posed backup file<input type="file" accept="application/json,.json"></label>' +
      '<p role="status"></p><button type="button">Close</button>';
    connectFileInput(dialog.querySelector("input"), dialog.querySelector("[role=status]"), storage);
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  const input = document.getElementById("location-file");
  if (input && location.protocol.endsWith("-extension:")) {
    const extension = globalThis.browser ?? globalThis.chrome;
    connectFileInput(input, document.getElementById("import-status"), extension.storage.local);
  }
  globalThis.XRepeatShowLocationImport = showImportDialog;
})();
