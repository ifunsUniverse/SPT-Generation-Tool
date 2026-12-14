const path = require('node:path');
const { createContentService } = require('../electron/services/content.cjs');
const directory = process.argv[2];
if (!directory) { console.error('Usage: node scripts/deploy.cjs <SPT installation folder>'); process.exit(1); }
const settings = { load: async () => ({ directory }) };
createContentService(settings, path.resolve(__dirname, '..', 'server-dist')).install().then(result => {
  console.log(`Installed server companion ${result.status.version}: ${result.status.modPath}`);
  console.log('Existing generated definitions were preserved. Restart the server to load the companion.');
}).catch(error => { console.error(error.message); process.exitCode = 1; });
