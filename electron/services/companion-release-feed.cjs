const { createHash, createPublicKey, verify } = require('node:crypto');
const { compareVersions, validateVersion } = (() => {
  const pattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-(rc|beta)\.(0|[1-9]\d{0,8}))?$/;
  const parse = value => {
    const parts = typeof value === 'string' && pattern.exec(value);
    if (!parts) throw new Error('Unsupported companion version format.');
    return [Number(parts[1]),Number(parts[2]),Number(parts[3]),parts[4] === 'beta' ? 0 : parts[4] === 'rc' ? 1 : 2,Number(parts[5] || 0)];
  };
  return {
    validateVersion: value => { parse(value); return value; },
    compareVersions: (a,b) => {
      const x=parse(a),y=parse(b);
      for(let i=0;i<x.length;i++) if(x[i]!==y[i])return Math.sign(x[i]-y[i]);
      return 0;
    }
  };
})();
const descriptorName = 'spt-gen-companion-update.json';
const signatureName = 'spt-gen-companion-update.sig';
const names = ['SPT.Generation.dll','SPT.Generation.Client.dll'];
const maxBinary = 16 * 1024 * 1024;
const maxManifest = 16 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function getReleaseTag(sptVersion) {
  if (!/^4\.1\.(?:6|[7-9]|[1-9]\d{1,3})$/.test(sptVersion)) throw new Error('No update channel for this SPT version.');
  return 'companion-spt-' + sptVersion;
}
function validRepository(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(value) && !value.endsWith('/.') && !value.endsWith('/..');
}
async function fetchBounded(fetcher, initial, max, accept) {
  let url = new URL(initial);
  const signal = AbortSignal.timeout(12000);
  for (let redirect=0; redirect<=3; redirect++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !accept(url,redirect)) throw new Error('Unexpected update host or route.');
    const response = await fetcher(url, { redirect:'manual', signal, headers:{ 'User-Agent':'SPT-Generation-Tool-Companion-Updater' }, credentials:'omit', cache:'no-store' });
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('Invalid release redirect.');
      url = new URL(location,url);
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error('GitHub release request failed ('+response.status+').'); }
    if (!response.body) throw new Error('Empty GitHub release response.');
    const reader=response.body.getReader(),chunks=[];
    let length=0;
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done)break;
        length+=value.byteLength;
        if(length>max)throw new Error('Release file exceeds the allowed size.');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(()=>{}); }
    return Buffer.concat(chunks,length);
  }
  throw new Error('Too many GitHub release redirects.');
}

function verifyDescriptor(raw, signature, publicKey, context) {
  const key=createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || signature.length !== 64 || !verify(null,raw,key,signature)) throw new Error('Invalid companion release signature.');
  const d=JSON.parse(raw.toString('utf8'));
  if (d?.schemaVersion!==1 || d.modGuid!=='com.sptgeneration.server' || d.clientGuid!==d.modGuid || d.channel!=='public' || d.storyEncountersEnabled!==false) throw new Error('Wrong companion release identity.');
  validateVersion(d.version);
  validateVersion(d.minimumAppVersion);
  if (d.sptVersion!==context.sptVersion || compareVersions(context.appVersion,d.minimumAppVersion)<0) return null;
  if (d.maximumAppVersionExclusive !== undefined && compareVersions(context.appVersion,validateVersion(d.maximumAppVersionExclusive))>=0) return null;
  if (!/^\d+\.\d+\.\d+$/.test(d.version) || compareVersions(d.version,context.installedVersion)<=0) return null;
  if (!d.files || Object.keys(d.files).length!==names.length || !names.every(name=>{
    const file=d.files[name];
    return file && /^[a-f0-9]{64}$/.test(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes>0 && file.bytes<=maxBinary;
  })) throw new Error('Release must contain both valid companion binaries.');
  return { version:d.version, sptVersion:d.sptVersion, minimumAppVersion:d.minimumAppVersion, files:Object.fromEntries(names.map(name=>[name,{sha256:d.files[name].sha256,bytes:d.files[name].bytes}])) };
}

function createReleaseFeed({ repository, publicKey, fetcher=globalThis.fetch }) {
  if (!validRepository(repository)) throw new Error('Configure a trusted GitHub release repository.');
  if (createPublicKey(publicKey).asymmetricKeyType!=='ed25519') throw new Error('Configure an Ed25519 release verification key.');
  const download = (tag,name,max) => {
    if (![...names,descriptorName,signatureName].includes(name)) throw new Error('Unexpected release file name.');
    const asset = 'https://github.com/'+repository+'/releases/download/'+tag+'/'+name;
    return fetchBounded(fetcher,asset,max,(url, redirects)=> redirects===0
      ? url.href===asset
      : ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname));
  };
  async function check(context) {
    const tag=getReleaseTag(context.sptVersion);
    const [raw,signature] = await Promise.all([download(tag,descriptorName,maxManifest),download(tag,signatureName,64)]);
    return verifyDescriptor(raw,signature,publicKey,context);
  }
  async function downloadPair(context, expectedVersion) {
    const candidate=await check(context);
    if (!candidate || candidate.version!==expectedVersion) throw new Error('The available release changed. Check again before downloading.');
    const tag=getReleaseTag(context.sptVersion);
    const buffers=await Promise.all(names.map(async name=>{
      const expected=candidate.files[name],bytes=await download(tag,name,expected.bytes);
      if (bytes.length!==expected.bytes || digest(bytes)!==expected.sha256) throw new Error('The companion binary does not match the signed release.');
      return [name,bytes];
    }));
    return { candidate, binaries:Object.fromEntries(buffers) };
  }
  return { check, downloadPair };
}
module.exports = { createReleaseFeed, verifyDescriptor, compareVersions, getReleaseTag };
