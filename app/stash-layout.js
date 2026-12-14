(function(root,factory){const api=factory();if(typeof module==='object')module.exports=api;else root.StashLayout=api;})(typeof window==='object'?window:globalThis,()=>{
  // First-fit rectangle packing. Each item retains its real footprint; no rotation or overlap.
  function pack(items,columns){
    columns=Math.max(1,Math.floor(columns));const rows=[],positions=[],cursors=new Map();
    for(const item of items){const width=Math.max(1,Math.min(64,Math.floor(item.width)||1)),height=Math.max(1,Math.min(64,Math.floor(item.height)||1));if(width>columns)throw Error('Inventory is narrower than an item.');let found=false;const key=width+':'+height,start=cursors.get(key)||0;
      for(let y=Math.floor(start/columns);!found;y++)for(let x=y===Math.floor(start/columns)?start%columns:0;x<=columns-width;x++){
        let free=true;for(let dy=0;free&&dy<height;dy++)for(let dx=0;dx<width;dx++)if(rows[y+dy]?.[x+dx]){free=false;break;}
        if(!free)continue;for(let dy=0;dy<height;dy++){rows[y+dy]||=[];for(let dx=0;dx<width;dx++)rows[y+dy][x+dx]=true;}positions.push({item,x,y,width,height});cursors.set(key,y*columns+x+1);found=true;break;
      }
    }return{positions,rows:rows.length,columns};
  }
  return{pack};
});
