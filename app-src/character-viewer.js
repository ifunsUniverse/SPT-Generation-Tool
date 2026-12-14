import * as THREE from 'three';
import { loadLocalGlb } from './local-glb.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { addAnimatedModel } from './animated-model.js';
import { cropIcon, referenceImage, signature, similarity } from './catalog-icon-match.js';

window.createCharacterViewer = function (host, options = {}) {
  const itemPreview = options.itemPreview === true;
  // Match Unity's serialized albedo sampler without mutating a texture shared
  // by materials with different wrap modes or UV transforms.
  function materialMap(material, maps, sampled, entry) {
    const source = maps.get(material.map);
    const setting = material.sampling;
    if (!source || !setting) return source || null;
    const wrapMode = value => [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.MirroredRepeatWrapping][value] ?? THREE.ClampToEdgeWrapping;
    const [s,t] = Array.isArray(setting.wrap) ? setting.wrap.map(wrapMode) : [source.wrapS,source.wrapT];
    const pair = (value,fallback) => Array.isArray(value) && value.length===2 && value.every(Number.isFinite) ? value : fallback;
    const scale=pair(setting.scale,[1,1]),offset=pair(setting.offset,[0,0]);
    if (s===source.wrapS && t===source.wrapT && scale[0]===1 && scale[1]===1 && offset[0]===0 && offset[1]===0) return source;
    const key=JSON.stringify([material.map,s,t,scale,offset]);
    if (sampled.has(key)) return sampled.get(key);
    const texture=source.clone();
    texture.wrapS=s;texture.wrapT=t;texture.repeat.set(...scale);texture.offset.set(...offset);texture.needsUpdate=true;
    sampled.set(key,texture);entry.textures.push(texture);
    entry.bytes += texture.image.width * texture.image.height * 4 * 4 / 3;
    return texture;
  }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(33, 1, .01, 100);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.setAttribute('aria-label', itemPreview ? 'Interactive item preview. Drag to orbit and scroll to zoom.' : 'Interactive 3D character. Drag to rotate and scroll to zoom.');
  renderer.domElement.setAttribute('role', 'img');
  host.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false; controls.minDistance = 1.5; controls.maxDistance = 8;
  controls.minPolarAngle = itemPreview ? .00001 : .2; controls.maxPolarAngle = itemPreview ? Math.PI-.00001 : Math.PI * .85;
  const viewerLights=[new THREE.HemisphereLight(0xeaf0e3, 0x586052, 2.5)];
  scene.add(...viewerLights);
  for (const [color, intensity, position] of [[0xfff0da, 3.4, [3, 5, 4]], [0xa7c1d0, 2, [-3, 3, -3]]]) {
    const light = new THREE.DirectionalLight(color, intensity); light.position.set(...position); viewerLights.push(light); scene.add(light);
  }
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(.83, .9, .04, 80), new THREE.MeshStandardMaterial({ color: 0x273126, roughness: .95, metalness: .2 }));
  platform.position.y = -.035; scene.add(platform);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.87, .002, 6, 100), new THREE.MeshBasicMaterial({ color: 0x8c9c6f }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -.01; scene.add(ring);
  const group = new THREE.Group(); scene.add(group);
  const prepared = new Map();
  let disposed = false, suspended = false, generation = 0, targetY = .95, radius = 3.8;
  let activeEntry, motion = 'idle', playing = true, speed = 1, frameId = 0, lastFrame = 0;
  function stopFrames() { cancelAnimationFrame(frameId); frameId = 0; lastFrame = 0; }
  function motionState() {
    const state = activeEntry?.animation?.state();
    host.dataset.steadyHold=String(!!state?.steady);
    host.dataset.animation = state?.clip || 'pose';host.dataset.sourceAnimation=state?.sourceClip||state?.clip||'pose'; host.dataset.animationTime = String(state?.time || 0);
    host.dataset.skinnedMeshes = String(state?.skinnedMeshes || 0); host.dataset.rigidAttachments = String(state?.rigidAttachments || 0);
    host.dataset.playing = String(!suspended && playing && state?.clip !== 'pose' && !state?.steady && !!state);
  }
  function animate(now) {
    frameId = 0;
    if (disposed || suspended || !playing || document.hidden || !activeEntry?.animation || motion === 'pose' || activeEntry.animation.state().steady || !host.clientHeight) { lastFrame = 0; return; }
    if (!lastFrame) lastFrame = now;
    const delta = (now - lastFrame) / 1000;
    if (delta >= 1 / 30) { activeEntry.animation.update(Math.min(delta, .1) * speed); lastFrame = now; motionState(); render(); }
    frameId = requestAnimationFrame(animate);
  }
  function startFrames() { if (!frameId && !disposed && !suspended && playing && !document.hidden && activeEntry?.animation && motion !== 'pose' && !activeEntry.animation.state().steady) frameId = requestAnimationFrame(animate); }
  function visibility() { if (document.hidden) stopFrames(); else startFrames(); }
  document.addEventListener('visibilitychange', visibility);
  function render() { if(itemPreview){platform.visible=ring.visible=options.hidePlatform!==true&&camera.position.y>=0;}if (!disposed && host.clientWidth && host.clientHeight) renderer.render(scene, camera); }
  function viewState(){return {rotation:activeEntry?.rotationRoot?[activeEntry.rotationRoot.rotation.x,activeEntry.rotationRoot.rotation.y,activeEntry.rotationRoot.rotation.z]:[0,0,0],position:camera.position.toArray(),target:controls.target.toArray()};}
  function publishView(){if(!itemPreview||!activeEntry)return;host.dataset.modelRotation=JSON.stringify(viewState().rotation);host.dataset.cameraPosition=JSON.stringify(camera.position.toArray());options.onViewChange?.(viewState());}
  controls.addEventListener('change', ()=>{render();publishView();});
  function reset() { camera.position.set(.8, targetY + .17, radius); controls.target.set(0, targetY, 0); controls.update(); render(); }
  function resize() {
    if (!host.clientWidth || !host.clientHeight || disposed) return;
    renderer.setSize(host.clientWidth, host.clientHeight, false); camera.aspect = host.clientWidth / host.clientHeight; camera.updateProjectionMatrix(); render(); if(itemPreview)options.onViewChange?.(viewState());
  }
  const observer = new ResizeObserver(resize); observer.observe(host); reset(); resize();
  const bytes = encoded => Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer;
  function disposeEntry(entry) {
    entry.animation?.dispose();
    const geometries = new Set(), materials = new Set();
    entry.group.traverse(o => { if (o.geometry) geometries.add(o.geometry); if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m); });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    entry.textures.forEach(t => t.dispose());
  }
  function display(key, entry) {
    prepared.delete(key); prepared.set(key, entry); group.clear(); group.add(entry.group);
    stopFrames(); activeEntry = entry; entry.animation?.select(motion); motionState(); startFrames();
    targetY = entry.targetY; radius = entry.radius; reset(); host.dataset.loaded = 'true';host.dataset.weaponSlots=JSON.stringify(entry.weapons||[]);host.dataset.heldWeaponType=entry.heldWeaponType||'';
    let total = [...prepared.values()].reduce((sum, e) => sum + e.bytes, 0);
    for (const [candidate, value] of prepared) {
      if (prepared.size <= 5 && total <= 256 * 1024 ** 2) break;
      if (candidate === key) continue;
      prepared.delete(candidate); total -= value.bytes; disposeEntry(value);
    }
    render();
  }
  function orient(rotation,keepCamera=true){
    if(!itemPreview||!activeEntry?.rotationRoot)return;
    const direction=camera.position.clone().sub(controls.target),zoom=direction.length()/radius;
    const entry=activeEntry;entry.rotationRoot.rotation.set(...rotation,'YXZ');entry.group.position.set(0,0,0);entry.group.updateMatrixWorld(true);
    const bounds=new THREE.Box3().setFromObject(entry.group),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    entry.group.position.set(-center.x,-bounds.min.y,-center.z);entry.targetY=targetY=size.y*.52;entry.radius=radius=Math.max(3.1,size.y*1.95,size.x*1.7,size.z*1.7);
    controls.target.set(0,targetY,0);if(keepCamera){direction.setLength(THREE.MathUtils.clamp(radius*zoom,controls.minDistance,controls.maxDistance));camera.position.copy(controls.target).add(direction);controls.update();}else reset();
    render();publishView();
  }
  return {
    rotateModel(axis,degrees){if(!itemPreview||!activeEntry?.rotationRoot||!['x','y','z'].includes(axis))return;const r=activeEntry.rotationRoot.rotation;const next=[r.x,r.y,r.z];next[['x','y','z'].indexOf(axis)]+=THREE.MathUtils.degToRad(degrees);orient(next);},
    standUpright(){if(!itemPreview||!activeEntry?.baseSize)return;const size=activeEntry.baseSize,yaw=activeEntry.rotationRoot.rotation.y;orient(size.x>size.y&&size.x>=size.z?[0,yaw,Math.PI/2]:size.z>size.y?[-Math.PI/2,yaw,0]:[0,yaw,0]);},
    setView(view){if(!itemPreview)return;const directions={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],top:[0,1,.001],bottom:[0,-1,.001],perspective:[.8,.17,3.8]};if(!directions[view])return;const size=activeEntry?.baseSize;
      const half=Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
      const frame=options.weaponWorkbench&&size&&['left','right'].includes(view)
        ?Math.max(controls.minDistance,size.y/(2*half*.68),size.z/(2*half*Math.max(camera.aspect,.2)*.80))
        :radius;
      const offset=new THREE.Vector3(...directions[view]).normalize().multiplyScalar(frame);camera.position.copy(controls.target).add(offset);const oldMin=controls.minPolarAngle,oldMax=controls.maxPolarAngle;controls.minPolarAngle=.00001;controls.maxPolarAngle=Math.PI-.00001;controls.update();controls.minPolarAngle=oldMin;controls.maxPolarAngle=oldMax;render();publishView();},
    resetItemView(){if(itemPreview){orient([0,0,0],false);publishView();}},
    itemViewState:viewState,
    projectPoints(points) {
      if(!itemPreview||!activeEntry?.staticRoot)return {};
      activeEntry.group.updateWorldMatrix(true,true); camera.updateMatrixWorld();
      const projected={};
      for(const [id,p] of Object.entries(points)){
        const world=activeEntry.staticRoot.localToWorld(new THREE.Vector3(...p)).project(camera);
        if(world.z>=-1&&world.z<=1)projected[id]=[(world.x+1)/2,(1-world.y)/2];
      }
      return projected;
    },
    restoreItemView(state){if(!itemPreview||!state||!Array.isArray(state.rotation)||state.rotation.length!==3||!state.rotation.every(Number.isFinite))return;orient(state.rotation,false);if(Array.isArray(state.position)&&state.position.length===3&&state.position.every(Number.isFinite)&&Array.isArray(state.target)&&state.target.length===3&&state.target.every(Number.isFinite)){camera.position.fromArray(state.position);controls.target.fromArray(state.target);controls.update();render();publishView();}},
    has: key => prepared.has(key),
    cancelPending() { generation++; },
    showCached(key) { const entry = prepared.get(key); if (!entry) return false; generation++; display(key, entry); return true; },
    async show(model, key, library) {
      if (prepared.has(key)) { generation++; display(key, prepared.get(key)); return; }
      const current = ++generation, entry = { group: new THREE.Group(), staticRoot: new THREE.Group(), textures: [], bytes: 0,weapons:model.weapons||[],heldWeaponType:model.heldWeaponType };
      if(itemPreview){entry.rotationRoot=new THREE.Group();entry.group.add(entry.rotationRoot);entry.rotationRoot.add(entry.staticRoot);}else entry.group.add(entry.staticRoot);
      const loader = new THREE.TextureLoader();
      const results = await Promise.allSettled(Object.entries(model.textures).map(async ([id, url]) => {
        const texture = await loader.loadAsync(url); texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        entry.textures.push(texture); entry.bytes += texture.image.width * texture.image.height * 4 * 4 / 3;
        return [id, texture];
      }));
      if (disposed || current !== generation) { disposeEntry(entry); return; }
      const failure = results.find(r => r.status === 'rejected');
      if (failure) { disposeEntry(entry); throw failure.reason; }
      const maps = new Map(results.map(r => r.value)), sampled = new Map();
      for (const data of model.meshes) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes(data.positions)), 3));
        if (data.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bytes(data.uv)), 2));
        geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes(data.indices)), 1));
        data.groups.forEach(g => geometry.addGroup(g.start, g.count, g.materialIndex));
        const nativeNormals = data.normals ? new Float32Array(bytes(data.normals)) : null;
        if (nativeNormals?.length === geometry.getAttribute('position').array.length) geometry.setAttribute('normal', new THREE.BufferAttribute(nativeNormals, 3));
        else geometry.computeVertexNormals();
        const materials = data.materials.map(m => new THREE.MeshStandardMaterial({
          color: new THREE.Color(...m.color), map: materialMap(m, maps, sampled, entry), roughness: .88,
          metalness: .02, side: THREE.DoubleSide, alphaTest: /hair|eyelash|beard/i.test(m.name || '') ? .3 : 0
        }));
        const mesh = new THREE.Mesh(geometry, materials); mesh.name = data.name; entry.staticRoot.add(mesh);
        entry.bytes += geometry.getAttribute('position').array.byteLength + (geometry.getAttribute('uv')?.array.byteLength || 0) + geometry.index.array.byteLength;
      }
      const bounds = itemPreview ? new THREE.Box3().setFromObject(entry.group) : new THREE.Box3();
      if(!itemPreview)model.meshes.forEach((data,i)=>{if(['body','feet','head'].includes(data.part))bounds.union(new THREE.Box3().setFromObject(entry.staticRoot.children[i]));});
      if(bounds.isEmpty())bounds.setFromObject(entry.group);
      const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
      if(itemPreview){entry.staticRoot.position.sub(center);entry.baseSize=size.clone();entry.group.position.set(0,size.y/2,0);}else entry.group.position.set(-center.x, -bounds.min.y, -center.z);
      entry.targetY = size.y * .52; entry.radius = Math.max(3.1, size.y * 1.95, size.x * 1.7);
      if (library && model.meshes.some(mesh => mesh.skin)) entry.animation = addAnimatedModel(entry, model, library);
      display(key, entry);
    },
    async showGlb(file,key) {
      if(!itemPreview)throw Error('GLB preview is available for items only.');
      const current=++generation, glb=await loadLocalGlb(file);
      const entry={group:new THREE.Group(),rotationRoot:new THREE.Group(),staticRoot:new THREE.Group(),textures:[],bytes:file.size,weapons:[]};
      entry.group.add(entry.rotationRoot);entry.rotationRoot.add(entry.staticRoot);entry.staticRoot.add(glb);
      const textures=new Set();
      let count=0;
      glb.traverse(o=>{
        if(o.isMesh)count++;
        for(const m of [].concat(o.material||[]))for(const t of Object.values(m))if(t?.isTexture)textures.add(t);
      });
      entry.textures=[...textures];
      if(disposed||current!==generation){disposeEntry(entry);return false;}
      const bounds=new THREE.Box3().setFromObject(glb),size=bounds.getSize(new THREE.Vector3()),longest=Math.max(size.x,size.y,size.z);
      if(!count||!Number.isFinite(longest)||longest<=0){disposeEntry(entry);throw Error('This GLB has no visible geometry to preview.');}
      const factor=1.3/longest;
      entry.staticRoot.scale.setScalar(factor);entry.staticRoot.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-factor);
      entry.baseSize=size.multiplyScalar(factor);entry.group.position.y=size.y/2;
      entry.targetY=size.y*.52;entry.radius=Math.max(3.1,size.y*1.95,size.x*1.7,size.z*1.7);
      display(key,entry);host.dataset.glbMeshCount=String(count);host.dataset.glbTextureCount=String(textures.size);return true;
    },
    reset,

    async snapshotCatalogIcon({ reference, backpack=false }={}) {
      if(!itemPreview||!activeEntry)throw new Error('Load an item before creating its catalog thumbnail.');
      const nativeImage=await referenceImage(reference);
      const expected=nativeImage&&signature(nativeImage,true);
      const bounds=new THREE.Box3().setFromObject(activeEntry.group);
      const size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
      const radius=Math.max(.02,size.length()), half=size.clone().multiplyScalar(.5);
      const iconCamera=new THREE.OrthographicCamera(-1,1,1,-1,.001,radius*5+1);
      const iconLights=new THREE.Group();
      iconLights.add(new THREE.HemisphereLight(0xffffff,0xd9dce0,2.6));
      const key=new THREE.DirectionalLight(0xfff8ee,2.2);iconLights.add(key,key.target);
      scene.add(iconLights);
      const previousSize=renderer.getSize(new THREE.Vector2()),ratio=renderer.getPixelRatio();
      const decorations=[platform,ring,...viewerLights], visible=decorations.map(o=>o.visible);
      function shot(yaw,pitch,pixels,flipped=false){
        iconCamera.up.set(0,flipped?-1:1,0);
        const direction=new THREE.Vector3(Math.cos(yaw)*Math.cos(pitch),Math.sin(pitch),Math.sin(yaw)*Math.cos(pitch));
        iconCamera.position.copy(center).addScaledVector(direction,radius*2+1);
        iconCamera.lookAt(center);iconCamera.updateMatrixWorld(true);
        const right=new THREE.Vector3().setFromMatrixColumn(iconCamera.matrixWorld,0);
        const up=new THREE.Vector3().setFromMatrixColumn(iconCamera.matrixWorld,1);
        const extent=v=>Math.max(.001,Math.abs(v.x)*half.x+Math.abs(v.y)*half.y+Math.abs(v.z)*half.z)*1.05;
        const x=extent(right), y=extent(up), aspect=x/y;
        Object.assign(iconCamera,{left:-x,right:x,top:y,bottom:-y});iconCamera.updateProjectionMatrix();
        key.position.copy(iconCamera.position).addScaledVector(up,radius*.65).addScaledVector(right,-radius*.4);
        key.target.position.copy(center);
        renderer.setSize(Math.max(5,Math.round(pixels*Math.min(1,aspect))),Math.max(5,Math.round(pixels*Math.min(1,1/aspect))),false);
        renderer.render(scene,iconCamera);
      }
      const fallback={yaw:backpack&&size.x>size.z?Math.PI/2:Math.PI,pitch:0};
      let best=fallback, high=-Infinity;
      try{
        decorations.forEach(o=>{o.visible=false;});
        renderer.setPixelRatio(1);
        if(expected){
          const score=(yaw,pitch,flipped=false)=>{
            shot(yaw,pitch,80,flipped);
            const observed=signature(renderer.domElement);
            if(observed){
              const result=similarity(expected,observed);
              if(result>high+1e-5){high=result;best={yaw,pitch,flipped};}
            }
          };
          score(fallback.yaw,0);
          for(let i=0;i<8;i++){
            const yaw=i*Math.PI/4;
            score(yaw,0);score(yaw,.35);
            if(backpack){score(yaw,0,true);score(yaw,.35,true);score(yaw,-.35,true);}
          }
          for(let i=0;i<4;i++)score(i*Math.PI/2,-.35);
          if(!backpack){score(Math.PI,1.55);score(Math.PI,-1.55);}
          const coarse=best;
          for(const dy of [-.22,.22])for(const dp of [-.15,0,.15])score(coarse.yaw+dy,Math.max(-1.56,Math.min(1.56,coarse.pitch+dp)),coarse.flipped);
        }
        shot(best.yaw,best.pitch,384,best.flipped);
        return {dataUrl:cropIcon(renderer.domElement,Number.isFinite(high)?expected.framing:null),matched:Number.isFinite(high)};
      } finally {
        scene.remove(iconLights);
        decorations.forEach((o,i)=>{o.visible=visible[i];});
        renderer.setPixelRatio(ratio);renderer.setSize(previousSize.x,previousSize.y,false);render();
      }
    },
    snapshotIcon() {
      if(!activeEntry)throw new Error('Load the weapon before creating its slot image.');
      const bounds=new THREE.Box3().setFromObject(activeEntry.group),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
      const width=Math.max(.01,size.z)*1.12,height=Math.max(.01,size.y)*1.12,aspect=width/height;
      const rawWidth=Math.max(32,Math.round(256*aspect)),shrink=Math.min(1,768/rawWidth),pixelWidth=Math.round(rawWidth*shrink),pixelHeight=Math.max(16,Math.round(256*shrink));
      const iconCamera=new THREE.OrthographicCamera(-width/2,width/2,height/2,-height/2,.01,100);
      iconCamera.position.copy(center).add(new THREE.Vector3(-10,0,0));iconCamera.lookAt(center);iconCamera.updateProjectionMatrix();
      const previousSize=renderer.getSize(new THREE.Vector2()),ratio=renderer.getPixelRatio(),floor=platform.visible,outline=ring.visible;
      try{platform.visible=false;ring.visible=false;renderer.setPixelRatio(1);renderer.setSize(pixelWidth,pixelHeight,false);renderer.render(scene,iconCamera);return renderer.domElement.toDataURL('image/png');}
      finally{renderer.setPixelRatio(ratio);renderer.setSize(previousSize.x,previousSize.y,false);platform.visible=floor;ring.visible=outline;render();}
    },
    snapshot() {render();return renderer.domElement.toDataURL('image/png');},
    cameraState: () => ({ position: camera.position.toArray(), target: controls.target.toArray() }),
    restoreCamera(state) { camera.position.fromArray(state.position); controls.target.fromArray(state.target); controls.update(); render(); },
    setAnimation(id) { motion = id; stopFrames(); activeEntry?.animation?.select(id); motionState(); render(); startFrames(); },
    setPlaying(value) { playing = !!value; stopFrames(); motionState(); startFrames(); },
    setSuspended(value) { suspended=!!value;stopFrames();motionState();if(!suspended){render();startFrames();} },
    setSpeed(value) { speed = value; },
    rotate(direction) { const v = camera.position.clone().sub(controls.target); v.applyAxisAngle(new THREE.Vector3(0, 1, 0), direction * Math.PI / 8); camera.position.copy(controls.target).add(v); controls.update(); },
    zoom(direction) { const v = camera.position.clone().sub(controls.target); const distance = THREE.MathUtils.clamp(v.length() * (direction > 0 ? .85 : 1.18), controls.minDistance, controls.maxDistance); v.setLength(distance); camera.position.copy(controls.target).add(v); controls.update(); },
    dispose() {
      disposed = true; generation++; stopFrames(); document.removeEventListener('visibilitychange', visibility); observer.disconnect(); controls.dispose();
      group.clear(); prepared.forEach(disposeEntry); prepared.clear();
      scene.traverse(o => { o.geometry?.dispose(); if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose(); });
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    }
  };
};
