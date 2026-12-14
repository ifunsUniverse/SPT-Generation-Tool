const test=require('node:test'),assert=require('node:assert/strict');
const {validateGridSizes,inventoryData}=require('../electron/services/containers.cjs');
const {describeBot}=require('../electron/services/bot-metadata.cjs');
test('storage dimensions change the selected native grid without changing item footprint',()=>{
 const id='bag',props={Grids:[{_name:'main',_props:{cellsH:6,cellsV:8}}]};
 const catalog={templates:{[id]:{_props:props}},items:new Map([[id,{width:3,height:4,properties:{},name:'Bag'}]])};
 const clone={id:'custom',cloneFrom:id,gridSizes:{main:{width:8,height:10}}};validateGridSizes(clone,props);
 const data=inventoryData(catalog,[clone]);assert.equal(data.containers.custom.grids[0].width,8);assert.equal(data.containers.custom.grids[0].height,10);assert.equal(data.items.custom.width,3);assert.equal(data.containers.bag.grids[0].width,6);
 for(const gridSizes of [{wrong:{width:2,height:2}},{main:{width:0,height:8}},{main:{width:2.5,height:8}},{main:{width:8,height:65}}])assert.throws(()=>validateGridSizes({gridSizes},props));
});
test('native BlackRock compartments keep their authored coordinates, not browser wrapping',()=>{
 const layouts=require('../electron/data/grid-layouts.json');assert.equal(layouts.blackrock.length,11);assert.equal(layouts.blackrock[0].y,0);assert.equal(layouts.blackrock[3].y,0);assert.ok(layouts.blackrock[4].y>layouts.blackrock[5].y);assert.ok(layouts.blackrock[9].x>layouts.blackrock[4].x);
});
test('body-part defaults retain all native health variants',()=>{
 const bot=describeBot('assault',{health:{BodyParts:[{Head:{min:30,max:30},Chest:{min:80,max:80}},{Head:{min:35,max:35},Chest:{min:100,max:100}}]}},{items:new Map()});
 assert.deepEqual(bot.bodyPartHealth.Head,{min:30,max:35});assert.deepEqual(bot.bodyPartHealth.Chest,{min:80,max:100});assert.equal(bot.bodyPartHealth.LeftArm,null);
});
