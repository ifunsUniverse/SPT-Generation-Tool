
const SAMPLE = 48;
function alphaBounds(data, width, height) {
  let left=width, top=height, right=-1, bottom=-1, count=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(data[(y*width+x)*4+3]>48){
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);count++;
  }
  return count ? {left,top,width:right-left+1,height:bottom-top+1,count} : null;
}

export async function referenceImage(url) {
  if(!/^data:image\/(png|webp|jpeg);base64,/.test(url || ''))return null;
  const img=new Image();img.src=url;
  try { await img.decode();return img; } catch { return null; }
}

export function signature(source, reference=false) {
  const w=source.naturalWidth||source.width, h=source.naturalHeight||source.height;
  if(!w||!h)return null;
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
  const scale=Math.min(1,96/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  ctx.drawImage(source,0,0,canvas.width,canvas.height);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  const b=alphaBounds(pixels.data,canvas.width,canvas.height);
  // Opaque catalog images don't provide a reliable silhouette; use the safe fallback.
  if(!b||(reference&&b.count>=canvas.width*canvas.height*.985))return null;
  const cropped=document.createElement('canvas');cropped.width=cropped.height=SAMPLE;
  const fit=Math.min((SAMPLE-4)/b.width,(SAMPLE-4)/b.height), dw=b.width*fit,dh=b.height*fit;
  const target=cropped.getContext('2d',{willReadFrequently:true});
  target.drawImage(canvas,b.left,b.top,b.width,b.height,(SAMPLE-dw)/2,(SAMPLE-dh)/2,dw,dh);
  const rgba=target.getImageData(0,0,SAMPLE,SAMPLE).data;
  const alpha=new Float32Array(SAMPLE*SAMPLE), tone=new Float32Array(alpha.length);
  for(let i=0;i<alpha.length;i++) {
    alpha[i]=rgba[i*4+3]/255;
    tone[i]=(rgba[i*4]*.2126+rgba[i*4+1]*.7152+rgba[i*4+2]*.0722)/255;
  }
  return {alpha,tone,aspect:b.width/b.height,framing:{left:b.left/canvas.width,top:b.top/canvas.height,width:b.width/canvas.width,height:b.height/canvas.height}};
}

export function similarity(a,b) {
  let overlap=0, cover=0, sumA=0,sumB=0,sqA=0,sqB=0,cross=0,n=0;
  for(let i=0;i<a.alpha.length;i++){
    const x=a.alpha[i],y=b.alpha[i];overlap+=Math.min(x,y);cover+=Math.max(x,y);
    if(x<.82||y<.82)continue;
    const p=a.tone[i],q=b.tone[i];sumA+=p;sumB+=q;sqA+=p*p;sqB+=q*q;cross+=p*q;n++;
  }
  const varianceA=sqA-sumA*sumA/Math.max(n,1), varianceB=sqB-sumB*sumB/Math.max(n,1);
  const correlation=n&&varianceA>.005&&varianceB>.005?(cross-sumA*sumB/n)/Math.sqrt(varianceA*varianceB):0;
  return overlap/Math.max(cover,1) - .20*Math.min(2,Math.abs(Math.log(a.aspect/b.aspect))) + .19*correlation;
}

export function cropIcon(source,framing) {
  const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0);
  const b=alphaBounds(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
  if(!b)throw new Error('The item thumbnail is empty.');
  const padding=Math.max(2,Math.round(Math.max(b.width,b.height)*.035));
  const result=document.createElement('canvas');
  result.width=framing?Math.max(b.width+2,Math.round(b.width/Math.max(.6,framing.width))):b.width+padding*2;
  result.height=framing?Math.max(b.height+2,Math.round(b.height/Math.max(.6,framing.height))):b.height+padding*2;
  const offset=(position,total,subject)=>Math.min(total-subject,Math.max(0,Math.round(position*total)));
  result.getContext('2d').drawImage(canvas,b.left,b.top,b.width,b.height,framing?offset(framing.left,result.width,b.width):padding,framing?offset(framing.top,result.height,b.height):padding,b.width,b.height);
  return result.toDataURL('image/png');
}
