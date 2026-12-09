from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parents[1]
output = root / 'dist'
output.mkdir(exist_ok=True)
extension = root / 'extension'
manifest = json.loads((extension / 'manifest.json').read_text())

header = """// ==UserScript==
// @name         X Repeat Filter
// @namespace    https://x-repeat-filter.local
// @version      {version}
// @description  Fold repeated posts, replies, and content matching local regional rules.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==
""".format(version=manifest["version"])

storage = """
  const listeners = new Set();
  globalThis.XRepeatStorage = {
    local: {
      async get(config) {
        return Object.fromEntries(Object.entries(config).map(([key, value]) =>
          [key, GM_getValue(key, value)]));
      },
      async set(config) {
        const changes = {};
        for (const [key, value] of Object.entries(config)) {
          changes[key] = { newValue: value };
          await GM_setValue(key, value);
        }
        for (const listener of listeners) listener(changes, "local");
      }
    },
    onChanged: { addListener: listener => listeners.add(listener) }
  };
"""
menu = '''
  GM_registerMenuCommand("Add country rule", () => {
    globalThis.XRepeatOpenCountryRule();
  });
  GM_registerMenuCommand("Add rule from a For You post", () => {
    globalThis.XRepeatPickRegionExample();
  });
  GM_registerMenuCommand("Import saved account locations", () => {
    globalThis.XRepeatShowLocationImport(globalThis.XRepeatStorage.local);
  });
  GM_registerMenuCommand("Remove a regional rule", async () => {
    const storage = globalThis.XRepeatStorage.local;
    const { regionRules } = await storage.get({ regionRules: [] });
    globalThis.XRepeatManageRegionRules(regionRules, async id => {
      const saved = await storage.get({ regionRules: [] });
      await storage.set({ regionRules: saved.regionRules.filter(rule => rule.id !== id) });
    });
  });
'''
css = json.dumps((extension / 'content.css').read_text())
source = header + '\n(() => {\n  "use strict";\n  GM_addStyle(' + css + ');\n'
source += storage
for name in ('duplicates.js', 'regions.js', 'rule-editor.js', 'content.js', 'location-import.js'):
    source += '\n' + (extension / name).read_text()
source += menu + '})();\n'
(output / 'x-repeat-filter.user.js').write_text(source)

with zipfile.ZipFile(output / 'x-repeat-filter.zip', 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(extension.rglob('*')):
        if path.is_file() and not path.name.startswith('.'):
            archive.write(path, Path('x-repeat-filter') / path.relative_to(extension))
with zipfile.ZipFile(output / 'x-repeat-filter.zip') as archive:
    assert archive.testzip() is None
    assert json.loads(archive.read('x-repeat-filter/manifest.json'))['version'] == manifest['version']
    for item in manifest['content_scripts']:
        for name in item['js'] + item['css']:
            assert 'x-repeat-filter/' + name in archive.namelist()
print('Packaged X Repeat Filter ' + manifest['version'])
