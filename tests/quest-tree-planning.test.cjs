const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path'),os=require('node:os');
const {createQuestPlanning}=require('../electron/services/quest-tree-planning.cjs');

test('Local quest planning is scoped, survives reopening, and guards draft chains',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'quest-plan-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const trader='aaaaaaaaaaaaaaaaaaaaaaaa', other='bbbbbbbbbbbbbbbbbbbbbbbb';
 const first='111111111111111111111111', second='222222222222222222222222';
 const a=path.join(root,'install-a'), b=path.join(root,'install-b');
 const board=createQuestPlanning(path.join(root,'board'));
 await Promise.all([first,second].map(id=>board.change(a,trader,{op:'add',id,mode:'imported',point:{x:80,y:22}})));
 await board.change(a,trader,{op:'link',id:second,previous:first});
 await assert.rejects(board.change(a,trader,{op:'link',id:first,previous:second}),/cycle/);
 await assert.rejects(board.change(a,trader,{op:'remove',id:first}),/Unlink/);
 await board.change(a,trader,{op:'move',id:second,point:{x:200,y:-9}});
 const reopened=createQuestPlanning(path.join(root,'board'));
 assert.deepEqual((await reopened.list(a,trader)).drafts[1],{id:second,mode:'imported',previousQuestId:first,point:{x:200,y:-9}});
 await reopened.complete(a,trader,first,'generated');
 assert.equal((await reopened.list(a,trader)).drafts[0].completed,undefined);
 await reopened.complete(a,trader,first,'imported');
 assert.equal((await reopened.list(a,trader)).drafts[0].completed,true);
 assert.equal((await reopened.list(b,trader)).drafts.length,0);
 assert.equal((await reopened.list(a,other)).drafts.length,0);
});
