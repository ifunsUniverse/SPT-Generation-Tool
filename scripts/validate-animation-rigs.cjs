const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const THREE = require('three');
const esbuild = require('esbuild');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createModelPreview } = require('../electron/services/model-preview.cjs');
const { loadCatalog } = require('../electron/services/catalog.cjs');
async function run() {
  const root = path.resolve('.test-output/model-catalog-check');
  const service = createModelPreview(createSettingsStore(root), path.join(root,'cache'), path.resolve('model-reader-dist/model-reader/model-reader.exe'));
  const compiled = esbuild.buildSync({ entryPoints: ['app-src/animated-model.js'], bundle:true, platform:'node', format:'cjs', packages:'external', write:false });
  const modulePath = path.resolve('app-src/rig-validation.cjs'), runtime = new Module(modulePath, module);
  runtime.filename = modulePath; runtime.paths = Module._nodeModulePaths(path.dirname(modulePath)); runtime._compile(compiled.outputFiles[0].text, modulePath);
  const { addAnimatedModel } = runtime.exports, vector = new THREE.Vector3();
  try {
    const { library } = await service.animations(), catalog = await loadCatalog('E:\\SPT 4.1.X');
    let count = 0;
    for(const role of [...catalog.bots.keys()].sort()) {
      const { model } = await service.load(role);
      const entry = { group:new THREE.Group(), staticRoot:new THREE.Group() }; entry.group.add(entry.staticRoot);
      for(const data of model.meshes) {
        const geometry = new THREE.BufferGeometry(), b=Buffer.from(data.positions,'base64');
        geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)),3));
        entry.staticRoot.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial()));
      }
      const animation = addAnimatedModel(entry, model, library); animation.select('walk');
      function sample() {
        entry.group.updateMatrixWorld(true); const positions=[];
        entry.group.traverse(mesh=>{
          if(!mesh.isSkinnedMesh) return;
          mesh.skeleton.update(); const total=mesh.geometry.attributes.position.count;
          for(let i=0;i<total;i+=Math.max(1,Math.floor(total/30))) {
            mesh.getVertexPosition(i,vector).applyMatrix4(mesh.matrixWorld);
            assert.ok([vector.x,vector.y,vector.z].every(v=>Number.isFinite(v)&&Math.abs(v)<5),`${role}: animation must preserve plausible character coordinates`);
            positions.push(vector.x,vector.y,vector.z);
          }
        }); return positions;
      }
      animation.update(.1); const first=sample(); animation.update(.5); const second=sample();
      assert.ok(first.some((v,i)=>Math.abs(v-second[i])>1e-4),`${role}: native clip must deform the skinned geometry`);
      assert.ok(animation.state().skinnedMeshes>=3); animation.dispose();
      const geometries=new Set(),materials=new Set(); entry.group.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});
      geometries.forEach(g=>g.dispose()); materials.forEach(m=>m.dispose()); entry.group.clear(); count++;
    }
    console.log(`PASS: native walk tracks deform all ${count} bot rigs, including reduced skeletons; sampled skin coordinates remain finite and within character bounds.`);
  } finally { service.dispose(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
