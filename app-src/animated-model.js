import * as THREE from 'three';

const clipCache = new WeakMap();
const floats = text => new Float32Array(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer);
function clipsFor(library) {
  if (!clipCache.has(library)) {
    clipCache.set(library, library.clips.map(clip => new THREE.AnimationClip(clip.id, clip.duration, clip.tracks.map(track => {
      const Track = track.property === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
      return new Track(`b${track.bone}.${track.property}`, floats(track.times), floats(track.values));
    }))));
  }
  return clipCache.get(library);
}

export function addAnimatedModel(entry, model, library) {
  const root = new THREE.Group(); entry.group.add(root);
  const bones = [], paths = new Map(), names = new Map(), restWorld = new Map(), rest = new Map(), skeletons = [];
  for (const definition of library.bones) {
    const bone = new THREE.Bone(); bone.name = `b${bones.length}`;
    bone.position.fromArray(definition.position); bone.quaternion.fromArray(definition.rotation); bone.scale.fromArray(definition.scale);
    (definition.parent < 0 ? root : bones[definition.parent]).add(bone);
    bones.push(bone); paths.set(definition.path, bone);
    names.set(definition.name, names.has(definition.name) ? null : bone);
  }
  if(model.holster){const bone=names.get(library.weaponAnchors?.[model.holster.anchor]);if(bone){bone.position.fromArray(model.holster.position);bone.quaternion.fromArray(model.holster.rotation);}}
  entry.group.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  for (const bone of bones) restWorld.set(bone, rootInverse.clone().multiply(bone.matrixWorld));
  function findBone(path, inverse) {
    if (paths.has(path)) return paths.get(path);
    // Reduced infected rigs omit twist/spine intermediates but retain joint names.
    const shared = names.get(path.split('/').at(-1));
    if (shared) { paths.set(path, shared); return shared; }
    const parentPath = [...paths.keys()].filter(candidate => path.startsWith(`${candidate}/`)).sort((a, b) => b.length - a.length)[0];
    const parent = paths.get(parentPath), world = inverse.clone().invert();
    const local = parent ? restWorld.get(parent).clone().invert().multiply(world) : world;
    const bone = new THREE.Bone(); bone.name = `b${bones.length}`;
    local.decompose(bone.position, bone.quaternion, bone.scale); (parent || root).add(bone);
    paths.set(path, bone); bones.push(bone); restWorld.set(bone, world); return bone;
  }
  let skinnedMeshes = 0, rigidAttachments = 0;
  const bodyMeshes=[];
  model.meshes.forEach((data, index) => {
    const original = entry.staticRoot.children[index];
    if (data.skin) {
      const skin = data.skin, geometry = original.geometry;
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(Uint8Array.from(atob(skin.indices), c => c.charCodeAt(0)).buffer), 4));
      geometry.setAttribute('skinWeight', new THREE.BufferAttribute(floats(skin.weights), 4));
      const inverses = skin.inverses.map(matrix => new THREE.Matrix4().set(...matrix));
      const selected = skin.paths.map((path, i) => findBone(path, inverses[i]));
      const skeleton = new THREE.Skeleton(selected, inverses), mesh = new THREE.SkinnedMesh(geometry, original.material);
      mesh.name = original.name; mesh.frustumCulled = false; root.add(mesh);
      mesh.bind(skeleton, new THREE.Matrix4()); mesh.normalizeSkinWeights(); skeletons.push(skeleton); skinnedMeshes++;
      if(['body','feet','head'].includes(data.part))bodyMeshes.push(mesh);
    } else if (data.attachTo || data.weaponAnchor) {
      const anchor=data.weaponAnchor?library.weaponAnchors?.[data.weaponAnchor]:data.attachTo;
      const bone = bones.find(bone => [...paths].some(([path, candidate]) => candidate === bone && path.split('/').at(-1) === anchor));
      if (!bone) throw new Error(`Character skeleton is missing ${anchor}.`);
      const mesh = new THREE.Mesh(original.geometry, original.material);
      mesh.matrixAutoUpdate = false;mesh.matrix.copy(data.boneLocal?new THREE.Matrix4():restWorld.get(bone).clone().invert());
      if(data.boneLocal){original.matrixAutoUpdate=false;original.matrix.copy(restWorld.get(bone));}
      bone.add(mesh); rigidAttachments++;
    } else root.add(new THREE.Mesh(original.geometry, original.material));
  });
  for (const bone of bones) rest.set(bone, { p: bone.position.clone(), q: bone.quaternion.clone(), s: bone.scale.clone() });
  const mixer = new THREE.AnimationMixer(root), clips = clipsFor(library);
  let active,requested,steady=false;
  const bodyBounds=new THREE.Box3(),staticBounds=new THREE.Box3(),deltaPosition=new THREE.Vector3();
  model.meshes.forEach((data,i)=>{if(['body','feet','head'].includes(data.part))staticBounds.union(new THREE.Box3().setFromObject(entry.staticRoot.children[i]));});
  function ground(){
    if(!bodyMeshes.length)return;
    root.position.set(0,0,0);entry.group.updateMatrixWorld(true);skeletons.forEach(s=>s.update());bodyBounds.makeEmpty();
    for(const mesh of bodyMeshes){mesh.computeBoundingBox();bodyBounds.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld));}
    deltaPosition.set((staticBounds.min.x+staticBounds.max.x-bodyBounds.min.x-bodyBounds.max.x)/2,staticBounds.min.y-bodyBounds.min.y,(staticBounds.min.z+staticBounds.max.z-bodyBounds.min.z-bodyBounds.max.z)/2);
    root.position.copy(deltaPosition);entry.group.updateMatrixWorld(true);skeletons.forEach(s=>s.update());
  }
  return {
    select(id) {
      mixer.stopAllAction();
      for (const [bone, pose] of rest) { bone.position.copy(pose.p); bone.quaternion.copy(pose.q); bone.scale.copy(pose.s); }
      requested=id;const actual=(id==='idle'||id==='relaxed')&&model.heldWeaponType?'armed-'+model.heldWeaponType:id;
      steady=actual.startsWith('armed-');
      const clip = clips.find(c => c.name === actual);
      root.visible = !!clip; entry.staticRoot.visible = !clip;
      active = clip ? mixer.clipAction(clip).reset().setLoop(THREE.LoopRepeat, Infinity).play() : null;
      if (active) {mixer.update(0);active.paused=steady;ground();}
      entry.group.updateMatrixWorld(true);
      skeletons.forEach(skeleton => skeleton.update());
    },
    update(delta) { if (active && !steady) {mixer.update(delta);ground();} },
    state: () => ({ steady, clip: active?requested:'pose',sourceClip:active?.getClip().name||'pose', time: active?.time || 0, skinnedMeshes, rigidAttachments, bones: bones.length }),
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(root); skeletons.forEach(skeleton => skeleton.dispose()); }
  };
}
