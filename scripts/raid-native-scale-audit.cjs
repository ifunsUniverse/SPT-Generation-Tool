const path = require('node:path');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { loadCatalog } = require('../electron/services/catalog.cjs');
const { createAppearanceService } = require('../electron/services/appearance.cjs');
const { createBundleImports } = require('../electron/services/bundle-imports.cjs');
const { createWeaponPreview } = require('../electron/services/weapon-preview.cjs');
const { weaponCatalog } = require('../electron/services/weapons.cjs');
const Rules = require('../app/weapon-rules.js');
const fs = require('node:fs/promises');

function bounds(preview) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let vertices = 0;
  for (const mesh of preview.meshes) {
    const data = Buffer.from(mesh.positions, 'base64');
    for (let index = 0; index + 11 < data.length; index += 12) {
      vertices++;
      for (let axis = 0; axis < 3; axis++) {
        const value = data.readFloatLE(index + axis * 4);
        min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
      }
    }
  }
  return { min, max, size: max.map((value, axis) => +(value - min[axis]).toFixed(4)), vertices, parts: preview.meshes.length };
}

(async () => {
  const directory = process.env.SPT_DIR || 'E:\\SPT 4.1.X';
  const settings = createSettingsStore(path.resolve('.test-output/raid-scale-settings'));
  await settings.save(directory);
  const catalog = await loadCatalog(directory);
  const appearance = createAppearanceService(settings, null, path.resolve('.test-output/raid-scale-preview'), path.resolve('model-reader-dist/model-reader/model-reader.exe'));
  const samples = [
    ['ammunition', /^5\.56x45mm M855$/i], ['key', /Dorm room 206 key/i], ['bitcoin', /Physical Bitcoin/i],
    ['LEDX', /LEDX Skin Transilluminator/i], ['pistol', /M9A3 9x19/i], ['rifle', /Colt M4A1/i],
    ['backpack', /6Sh118 raid backpack/i], ['container', /S I C C organizational pouch/i]
  ];
  for (const [label, pattern] of samples) {
    if (process.argv.includes('--custom-only')) break;
    if (process.env.RAID_SCALE_ONLY && !process.env.RAID_SCALE_ONLY.split(',').includes(label)) continue;
    const entry = [...catalog.items.values()].find(item => pattern.test(item.name));
    if (!entry) { console.log(JSON.stringify({ label, error: 'No matching installed item' })); continue; }
    const began = performance.now();
    try {
      const native = await appearance.raidPreview(entry.id, null);
      const nativeMs = Math.round(performance.now() - began);
      const normalized = await appearance.preview(entry.id, null);
      console.log(JSON.stringify({ label, id: entry.id, name: entry.name, nativeMs,
        native: bounds(native.preview), catalog: bounds(normalized.preview),
        nativeScale: native.nativeScale, rootScale: native.preview.meshes[0]?.nativeRootScale,
        rootPosition: native.preview.meshes[0]?.nativeRootPosition, variant: native.variant }));
    } catch (error) { console.log(JSON.stringify({ label, id: entry.id, error: error.message })); }
  }
  const generations = JSON.parse(await fs.readFile(path.join(directory, 'SPT_Runtime/user/mods/SPT-Generation/content/generations.json'), 'utf8'));
  const custom = (generations.items || []).find(item => item.asset?.sha256 && catalog.items.has(item.cloneFrom));
  if (custom) {
    const helper = path.resolve('model-reader-dist/model-reader/model-reader.exe');
    const imports = createBundleImports(path.resolve('.test-output/raid-scale-imports'), helper);
    const customAppearance = createAppearanceService(settings, imports, path.resolve('.test-output/raid-scale-preview'), helper);
    const began = performance.now();
    try {
      const native = await customAppearance.raidPreview(custom.cloneFrom, custom.asset);
      console.log(JSON.stringify({ label: 'custom', id: custom.id, name: custom.name,
        nativeMs: Math.round(performance.now() - began), native: bounds(native.preview), nativeScale: native.nativeScale }));
    } catch (error) { console.log(JSON.stringify({ label: 'custom', id: custom.id, error: error.message })); }
  }
  if (process.argv.includes('--weapon')) {
    const previewer = createWeaponPreview(settings, path.resolve('.test-output/raid-scale-weapons'), path.resolve('model-reader-dist/model-reader/model-reader.exe'));
    const build = Rules.factory(weaponCatalog(catalog), '5447a9cd4bdc2dbd208b4567');
    const started = performance.now();
    const result = await previewer.character(build);
    console.log(JSON.stringify({ label: 'assembled-rifle', nativeMs: Math.round(performance.now() - started), parts: build.parts.length,
      bounds: bounds(result.preview), warnings: result.preview.warnings, cacheHits: result.cacheHits }));
    const world = await previewer.world(build);
    console.log(JSON.stringify({ label: 'world-rifle', bounds: bounds(world.preview), cacheHits: world.cacheHits }));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
