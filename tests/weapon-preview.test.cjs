const {test}=require('node:test'),assert=require('node:assert/strict');const {assemble,partialBuild}=require('../electron/services/weapon-preview.cjs');
const root='a',grip='b',optic='c';const data={weapons:[root],parts:[root,grip,optic],items:{a:{slots:[{name:'mod_grip',filters:[{allow:[grip]}],required:true}]},b:{slots:[{name:'mod_scope',filters:[{allow:[optic]}]}]},c:{slots:[]}}};
test('weapon preview accepts partial builds while enforcing compatibility and parent paths',()=>{
 assert.deepEqual(partialBuild(data,{baseId:root,parts:[]}).parts,[]);
 assert.equal(partialBuild(data,{baseId:root,parts:[{parent:'root/mod_grip',slot:'mod_scope',tpl:optic},{parent:'root',slot:'mod_grip',tpl:grip}]}).parts.length,2);
 for(const parts of [[{parent:'root',slot:'mod_grip',tpl:optic}],[{parent:'root/mod_grip',slot:'mod_scope',tpl:optic}],[{parent:'../root',slot:'mod_grip',tpl:grip}],[{parent:'root',slot:'mod_grip',tpl:grip},{parent:'root',slot:'mod_grip',tpl:grip}]])assert.throws(()=>partialBuild(data,{baseId:root,parts}));
});
const matrix=(x,y,z)=>[[1,0,0,x],[0,1,0,y],[0,0,1,z],[0,0,0,1]];
const component=slots=>{const b=Buffer.alloc(36);[0,0,0,1,0,0,0,1,0].forEach((n,i)=>b.writeFloatLE(n,i*4));return{meshes:[{name:'test',positions:b.toString('base64'),materials:[]}],textures:{},slots};};
const positions=m=>{const b=Buffer.from(m.positions,'base64');return Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4));};
test('weapon preview composes nested native sockets and removes attachment subtrees',()=>{
 const build={baseId:root,parts:[{parent:'root',slot:'mod_grip',tpl:grip},{parent:'root/mod_grip',slot:'mod_scope',tpl:optic}]},components={a:component({mod_grip:matrix(2,0,0)}),b:component({mod_scope:matrix(0,0,3)}),c:component({})};
 const result=assemble(build,components);assert.deepEqual(result.renderedPaths,['root','root/mod_grip','root/mod_grip/mod_scope']);assert.equal(result.warnings.length,0);
 const p=result.meshes.map(positions);assert.ok(Math.abs((p[1][0]-p[0][0])-4/3)<1e-5);assert.ok(Math.abs(p[2][2]-p[1][2]-2)<1e-5);
 assert.equal(assemble({baseId:root,parts:[]},components).meshes.length,1);
 delete components.a.slots.mod_grip;const missing=assemble(build,components);assert.deepEqual(missing.renderedPaths,['root']);assert.equal(missing.warnings.length,2);
});

test('weapon preview applies the native per-component mounting rotation and offset',()=>{
 const a=component({mod_grip:matrix(0,0,0)}),b=component({});b.mount=[[1,0,0,0],[0,0,-1,2],[0,1,0,0],[0,0,0,1]];
 const result=assemble({baseId:root,parts:[{parent:'root',slot:'mod_grip',tpl:grip}]},{a,b});const base=positions(result.meshes[0]),part=positions(result.meshes[1]);
 assert.equal(part[7],part[1]);assert.equal(part[8]-part[2],1);assert.equal(part[1]-base[1],2);
});

test('empty extraction errors and malformed component caches never reach mesh iteration',()=>{
 const {validComponent}=require('../electron/services/weapon-preview.cjs');
 for(const bad of [{error:''},{error:'StopIteration'},{},{meshes:{}},{meshes:[]}]){assert.equal(validComponent(bad),false);assert.throws(()=>assemble({baseId:root,parts:[]},{a:bad}),error=>!(error instanceof TypeError)&&/root:/.test(error.message));}
 assert.equal(validComponent(component({})),true);
});

test('character weapon geometry stays in meters and is relative to the native weapon root',()=>{
 const a=component({});a.rootMount=matrix(2,0,0);const result=assemble({baseId:root,parts:[]},{a},true),p=positions(result.meshes[0]);assert.deepEqual(p,[-2,0,0,-1,0,0,-2,1,0]);
});

test('visual attachment anchors match the normalized nested mesh, including unused sockets',()=>{
 const build={baseId:root,parts:[{parent:'root',slot:'mod_grip',tpl:grip},{parent:'root/mod_grip',slot:'mod_scope',tpl:optic}]};
 const components={a:component({mod_grip:matrix(2,0,0),unused:matrix(.4,0,0)}),b:component({mod_scope:matrix(0,0,3)}),c:component({})};
 const result=assemble(build,components);
 for(const [index,id] of [[1,'root/mod_grip'],[2,'root/mod_grip/mod_scope']])
  result.mounts[id].forEach((value,axis)=>assert.ok(Math.abs(value-positions(result.meshes[index])[axis])<1e-6));
 assert.ok(result.mounts['root/unused'][0]<result.mounts['root/mod_grip'][0]);
 assert.equal(assemble(build,components,false,true).mounts,undefined);
});

test('weapon preview rotates and normalizes native surface normals in the final mount space',()=>{
 const a=component({mod_grip:matrix(0,0,0)}),b=component({});
 b.mount=[[2,0,0,7],[0,0,-3,-2],[0,4,0,9],[0,0,0,1]];
 const normals=Buffer.alloc(36);for(let i=0;i<3;i++)normals.writeFloatLE(1,i*12+8);
 b.meshes[0].normals=normals.toString('base64');
 const result=assemble({baseId:root,parts:[{parent:'root',slot:'mod_grip',tpl:grip}]},{a,b},false,true);
 assert.deepEqual(positions({positions:result.meshes[1].normals}),[0,-1,0,0,-1,0,0,-1,0]);
 assert.equal(result.meshes[0].normals,undefined);
});
