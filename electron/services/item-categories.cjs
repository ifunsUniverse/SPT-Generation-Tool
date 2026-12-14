// IDs come from EFT's template/handbook hierarchy. Item names are never classifiers.
function ancestry(id, source, parent) {
  const out=[],seen=new Set();while(id&&!seen.has(id)){seen.add(id);out.push(id);id=source[id]?.[parent];}return out;
}
function browserCategories(templates, handbook, locale) {
  const nodes=Object.fromEntries(handbook.Categories.map(c=>[c.Id,c]));
  const specs=[
    ['valuables','Valuables & jewelry',['5b47574386f77428ca22b2f1'],['57864a3d24597754843f8721']],
    ['weapons','Weapons',['5b5f78dc86f77409407a7f8e'],['5422acb9af1c889c16000029']],
    ['mods','Weapon modifications',['5b5f71a686f77447ed5636ab'],['5448fe124bdc2da5018b4567']],
    ['magazines','Magazines',['5b5f754a86f774094242f19b'],['5448bc234bdc2d3c308b4569']],
    ['ammo','Ammunition & grenades',['5b47574386f77428ca22b346','5b5f7a2386f774093f2ed3c4'],['5485a8684bdc2da71d8b4567','543be6564bdc2df4348b4568']],
    ['headsets','Headsets',['5b5f6f3c86f774094242ef87'],['5645bcb74bdc2ded0b8b4578']],
    ['equipment','Helmets & equipment',['5b47574386f77428ca22b33f'],['543be5f84bdc2dd4348b456a']],
    ['rigs','Tactical rigs',['5b5f6f8786f77447ed563642'],['5448e5284bdc2dcb718b4567']],
    ['backpacks','Backpacks',['5b5f6f6c86f774093f2ecf0b'],['5448e53e4bdc2d60728b4567']],
    ['armor','Armor & plates',['5b5f701386f774093f2ecf0f','6564b96a189fe36f356d177c'],['5448e54d4bdc2dcc718b4568','644120aa86ffbe10ee032b6f']],
    ['keys','Mechanical keys',['5c518ec986f7743b68682ce2'],['5c99f98d86f7745c314214b3']],
    ['keycards','Keycards',['5c518ed586f774119a772aee'],['5c164d2286f774194c5e69fa']],
    ['quest','Quest items',['5b619f1a86f77450a702a6f3'],[]],
    ['containers','Containers',['5b5f6fa186f77409407a7eb7','5b5f6fd286f774093f2ecf0d'],['5795f317245977243854e041']],
    ['medical','Medical supplies',['5b47574386f77428ca22b344'],['543be5664bdc2dd4348b4569']],
    ['food','Food & drinks',['5b47574386f77428ca22b340'],['543be6674bdc2df1348b4569']],
    ['barter','Barter items',['5b47574386f77428ca22b33e'],['5448eb774bdc2d0a728b4567']],
    ['special','Special equipment',['5b47574386f77428ca22b345'],['5447e0e74bdc2d3c308b4567']]
  ];
  const groups=specs.map(([id,name,handbookRoots,templateRoots])=>({id,name,handbookRoots,templateRoots,children:handbook.Categories.filter(c=>!(handbookRoots.length===1&&handbookRoots.includes(c.Id))&&handbookRoots.some(root=>ancestry(c.Id,nodes,'ParentId').includes(root))).map(c=>({id:'h:'+c.Id,name:locale[c.Id]||templates[c.Id]?._name||'Armor plates',parentId:c.ParentId?'h:'+c.ParentId:null}))}));
  const medical=groups.find(g=>g.id==='medical');medical.children.push({id:'medical:pain',name:'Painkillers'},{id:'medical:fracture',name:'Splints'},{id:'medical:surgery',name:'Surgical kits'});
  groups.find(g=>g.id==='armor').children.push({id:'t:644120aa86ffbe10ee032b6f',name:'Armor plates'});
  return {groups, classify(item,categoryId){
    const h=ancestry(categoryId,nodes,'ParentId'),t=ancestry(item._id,templates,'_parent'),tags=[...h.map(id=>'h:'+id),...t.map(id=>'t:'+id)];
    for(const g of groups)if(g.handbookRoots.some(id=>h.includes(id))||g.templateRoots.some(id=>t.includes(id))||g.id==='quest'&&item._props?.QuestItem)tags.push(g.id);
    const damage=item._props?.effects_damage||{};
    if(tags.includes('medical')){if(damage.Pain)tags.push('medical:pain');if(damage.Fracture&&!damage.DestroyedPart&&!t.includes('5448f39d4bdc2d0a728b4568'))tags.push('medical:fracture');if(damage.DestroyedPart)tags.push('medical:surgery');}
    return tags;
  }};
}
module.exports={browserCategories,ancestry};
