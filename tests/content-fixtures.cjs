const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createInstallation, testDirectory } = require('./fixtures.cjs');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createContentService } = require('../electron/services/content.cjs');

const BANDAGE = '544fb25a4bdc2dfb738b4567', RUB = '5449016a4bdc2d6f028b456f', TRADER = '54cb50c76803fa8b248b4571';
async function write(file, value) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(value, null, 2)); }
async function contentFixture(realBundle = false) {
  const root = await testDirectory('content');
  const installation = path.join(root, 'SPT');
  const server = await createInstallation(installation, '4.1.6-RELEASE', true);
  const db = path.join(server, 'SPT_Data', 'database');
  const items = {
    [BANDAGE]: { _id: BANDAGE, _name: 'bandage', _parent: '54009119af1c881c07000029', _type: 'Item', _props: { Name: 'Bandage', ShortName: 'Bandage', Description: 'A bandage', Weight: .1, Width: 1, Height: 1, StackMaxSize: 1, QuestItem: false, Unlootable: false, CanSellOnRagfair: true } },
    [RUB]: { _id: RUB, _name: 'roubles', _parent: '543be5dd4bdc2deb348b4569', _type: 'Item', _props: { Name: 'Roubles', ShortName: 'RUB', Weight: 0, StackMaxSize: 500000, QuestItem: false } },
    '111111111111111111111111': { _id: '111111111111111111111111', _name: 'Quest object', _type: 'Item', _props: { QuestItem: true } },
    '222222222222222222222222': { _id: '222222222222222222222222', _name: 'Inventory root', _type: 'Node', _props: {} }
  };
  await Promise.all([
    write(path.join(db, 'templates', 'items.json'), items),
    write(path.join(db, 'templates', 'handbook.json'), { Categories: [{ Id: '54009119af1c881c07000029' }], Items: Object.keys(items).map(Id => ({ Id, ParentId: '54009119af1c881c07000029', Price: 1000 })) }),
    write(path.join(db, 'templates', 'quests.json'), {}),
    write(path.join(db, 'globals.json'), { ItemPresets: {} }),
    write(path.join(db, 'locales', 'global', 'en.json'), { [`${BANDAGE} Name`]: 'Aseptic bandage', [`${BANDAGE} ShortName`]: 'Bandage' }),
    write(path.join(db, 'bots', 'types', 'assault.json'), { inventory: { equipment: { Headwear: { [BANDAGE]: 1 } } } }),
    write(path.join(db, 'traders', TRADER, 'base.json'), { _id: TRADER, nickname: 'Prapor', name: 'Prapor', loyaltyLevels: [{}, {}, {}, {}] }),
    write(path.join(db, 'locations', 'woods', 'base.json'), { _Id: '5704e3c2d2720bac5b8b4567', Id: 'Woods', Name: 'Woods' })
  ]);
  const settings = createSettingsStore(path.join(root, 'settings'));
  await settings.save(installation);
  const bundle = realBundle ? path.resolve(__dirname, '..', 'server-dist') : path.join(root, 'bundle');
  if (!realBundle) {
    const bytes = Buffer.from('test companion binary, not executable');
    await fs.mkdir(bundle); await fs.writeFile(path.join(bundle, 'SPT.Generation.dll'), bytes);
    await write(path.join(bundle, 'loader-manifest.json'), { modGuid: 'com.sptgeneration.server', version: '0.2.0', sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const service = createContentService(settings, bundle);
  return { root, installation, server, db, items, settings, bundle, service, modPath: path.join(server, 'user', 'mods', 'SPT-Generation') };
}
module.exports = { contentFixture, write, BANDAGE, RUB, TRADER };
