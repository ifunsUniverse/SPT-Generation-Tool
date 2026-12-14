import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LoadingManager, TextureLoader } from 'three';

const maxBytes=64*1024*1024;
const badFile=()=>new Error('This is not a valid GLB 2.0 file. Export it from Blender as glTF Binary (.glb).');

export async function loadLocalGlb(file) {
  if(!file||!file.name.toLowerCase().endsWith('.glb'))throw new Error('Choose one Blender .glb file.');
  if(file.size>maxBytes)throw new Error('Choose a GLB under 64 MB for preview.');
  const bytes=await file.arrayBuffer();
  if(bytes.byteLength<20)throw badFile();
  const header=new DataView(bytes), jsonSize=header.getUint32(12,true);
  if(header.getUint32(0,true)!==0x46546c67||header.getUint32(4,true)!==2||
     header.getUint32(8,true)!==bytes.byteLength||header.getUint32(16,true)!==0x4e4f534a||
     jsonSize===0||jsonSize>bytes.byteLength-20||jsonSize>8*1024*1024)throw badFile();
  let json;
  try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(bytes,20,jsonSize)));}
  catch{throw badFile();}
  if(!json||json.asset?.version!=='2.0')throw badFile();
  if(!Array.isArray(json.meshes)||!json.meshes.length)throw new Error('This GLB has no meshes to preview.');
  for(const list of ['images','buffers']){
    if(json[list]!==undefined&&!Array.isArray(json[list]))throw badFile();
    if(json[list]?.some(e=>!e||typeof e!=='object'||'uri' in e))throw new Error('Export a self-contained GLB with its textures embedded. External files and URLs are not loaded.');
  }
  if(json.images?.some(img=>!Number.isInteger(img.bufferView)||!['image/png','image/jpeg','image/webp','image/avif'].includes(img.mimeType)))throw new Error('Use embedded PNG, JPEG, WebP or AVIF textures for preview.');
  if(json.extensionsUsed!==undefined&&!Array.isArray(json.extensionsUsed))throw badFile();
  if(json.extensionsUsed?.some(x=>['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu'].includes(x)))throw new Error('Export the GLB without Draco, Meshopt, or KTX2 compression for preview.');
  const manager=new LoadingManager();
  manager.setURLModifier(url=>{if(!url.startsWith('blob:'))throw Error('External GLB resources are not allowed.');return url;});
  const loader=new GLTFLoader(manager);
  // Use local image elements, not fetch(), so renderer network access stays disabled.
  loader.register(parser=>{parser.textureLoader=new TextureLoader(manager);return {name:'LocalPreviewImages'};});
  try{const gltf=await loader.parseAsync(bytes,'');if(!gltf.scene)throw badFile();return gltf.scene;}
  catch{throw new Error('Could not open this GLB. Try exporting a fresh, uncompressed GLB with its textures embedded.');}
}
