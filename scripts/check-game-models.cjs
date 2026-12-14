const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createModelPreview } = require('../electron/services/model-preview.cjs');
const { loadCatalog } = require('../electron/services/catalog.cjs');
async function run() {
  const root = path.resolve('.test-output', 'model-catalog-check');
  const settings = createSettingsStore(root); await settings.save('E:\\SPT 4.1.X');
  const service = createModelPreview(settings, path.join(root, 'cache'), path.resolve('model-reader-dist/model-reader/model-reader.exe'));
  const catalog = await loadCatalog('E:\\SPT 4.1.X');
  await service.start();
  const deadline = Date.now() + 240000;
  while(service.status().preloading && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve,100));
  assert.equal(service.status().failed,0,'Every rigged preview should prepare successfully');
  const failures = [], warnings = [];
  for (const role of [...catalog.bots.keys()].sort()) {
    try {
      const result = await service.load(role); const model = result.model;
      assert.ok(Object.keys(model.textures).length > 0, 'Textures must be present');
      for (const part of ['body', 'feet', 'head']) {
        const meshes = model.meshes.filter(m => m.part === part); assert.ok(meshes.length, `${part} must be present`);
        assert.ok(meshes.some(m => m.materials.some(mat => mat.map)), `${part} must be textured`);
        assert.ok(meshes.every(m => m.skin), `${part} must preserve its native skin weights`);
        const values = meshes.flatMap(m => { const b = Buffer.from(m.positions, 'base64'), values = []; for (let i = 4; i < b.length; i += 12) values.push(b.readFloatLE(i)); return values; });
        assert.ok(values.every(Number.isFinite));
        if (part === 'feet') assert.ok(Math.max(...values) - Math.min(...values) > .5, 'Legs must be upright');
      }
      for(const mesh of model.meshes.filter(m=>m.skin)) {
        const positions=Buffer.from(mesh.positions,'base64'), weights=Buffer.from(mesh.skin.weights,'base64'), indices=Buffer.from(mesh.skin.indices,'base64');
        assert.equal(weights.length, positions.length / 3 * 4); assert.equal(indices.length, weights.length / 2);
        assert.equal(mesh.skin.paths.length, mesh.skin.inverses.length);
        for(const matrix of mesh.skin.inverses) assert.ok(matrix.length===16 && matrix.every(Number.isFinite));
        for(let vertex=0;vertex<weights.length;vertex+=16) {
          let total=0; for(let j=0;j<4;j++) { const weight=weights.readFloatLE(vertex+j*4), index=indices.readUInt16LE(vertex/2+j*2); assert.ok(Number.isFinite(weight)&&weight>=0&&weight<=1.001); if(weight>0) assert.ok(index<mesh.skin.paths.length); total+=weight; }
          assert.ok(Math.abs(total-1)<.01,'Skin weights must be normalized');
        }
      }
      if (model.warnings.length) warnings.push({ role, warnings: model.warnings });
      console.log(`PASS ${role} (${model.meshes.length} meshes, ${Object.keys(model.textures).length} textures${model.warnings.length ? ', warnings' : ''})`);
    } catch (error) { failures.push({ role, message: error.message }); console.log(`FAIL ${role}: ${error.message.slice(0, 220)}`); }
  }
  await fs.writeFile(path.join(root, 'results.json'), JSON.stringify({ roles: catalog.bots.size, failures, warnings }, null, 2));
  console.log(JSON.stringify({ roles: catalog.bots.size, failures, warningCount: warnings.length }));
  assert.equal(failures.length, 0);
}
run().catch(e => { console.error(e); process.exitCode = 1; });
