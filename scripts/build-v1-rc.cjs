
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const env={...process.env,SPT_COMPANION_OUT:path.join(root,'.test-output','v1-rc2-companions'),SPT_PUBLIC_RELEASE:'1'};
const run=(script,args=[])=>{
 const x=spawnSync(process.execPath,[path.resolve(root,script),...args],{cwd:root,env,stdio:'inherit',windowsHide:true});
 if(x.status!==0)throw x.error||new Error(script+' failed: '+x.status);
};
for(const file of ['model-reader-dist/model-reader/model-reader.exe','raid-viewer-unity/Build/SPT-Raid-Viewer.exe','build/icon.ico']){
 if(!fs.existsSync(path.resolve(root,file)))throw new Error('Build the model reader, native viewer and app icon first; missing '+file);
}
run('node_modules/esbuild/bin/esbuild',['app-src/character-viewer.js','--bundle','--format=iife','--outfile=app/character-viewer.js','--legal-comments=eof']);
run('scripts/build-client.cjs');run('scripts/build-server.cjs');
run('node_modules/electron-builder/out/cli/cli.js',['--config','scripts/electron-builder-v1.cjs','--win','--x64',...process.argv.includes('--portable')?['portable']:['--dir']]);
