// SPT ItemHelper.GetItemSize: largest extension per side, plus force-added extensions.
// Use the factory graph for handbook weapons; no meshes or Unity bundles are loaded.
function inventoryFootprint(template,templates,preset){
 const props=template._props||{},max=[0,0,0,0],add=[0,0,0,0],keys=['ExtraSizeLeft','ExtraSizeRight','ExtraSizeUp','ExtraSizeDown'];
 const graph=preset?._items||[{_tpl:template._id}];
 for(const item of graph){const p=templates[item._tpl]?._props||{};keys.forEach((key,i)=>{const v=Math.max(0,Number(p[key])||0);if(p.ExtraSizeForceAdd)add[i]+=v;else max[i]=Math.max(max[i],v);});}
 return{width:Math.max(1,Math.min(64,(Number(props.Width)||1)+max[0]+max[1]+add[0]+add[1])),height:Math.max(1,Math.min(64,(Number(props.Height)||1)+max[2]+max[3]+add[2]+add[3]))};
}
module.exports={inventoryFootprint};
