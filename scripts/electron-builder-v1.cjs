
const path=require('node:path');
const config=require('../package.json').build;
module.exports={
 ...config,
 extraMetadata:{version:'1.0.0-rc.2',releaseChannel:'public'},
 directories:{...config.directories,output:'release/v1-rc2'},
 files:[...config.files,'!app/assets/backdrops/story-encounters-unsent-message.webp','!electron/services/director-pack.cjs'],
 extraResources:config.extraResources.map(r=>r.from==='server-dist'?{...r,from:'.test-output/v1-rc2-companions'}:r)
};
