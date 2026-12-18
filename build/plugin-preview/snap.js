// Shared by the shell and main process. Coordinates are device-independent pixels.
const snapGeometry=(()=>{
  const portion=t=>t<.16?1/4:t<.35?1/3:t<=.65?1/2:t<=.84?2/3:3/4;
  function region(box,side,share,gap=0){
    const r={...box};
    if(side==='left'||side==='right'){
      r.width=box.width*share-gap/2;
      if(side==='right')r.x+=box.width-r.width;
    }else{
      r.height=box.height*share-gap/2;
      if(side==='down')r.y+=box.height-r.height;
    }
    return r;
  }
  function desktop({x,y},{bounds:b,workArea:a}){
    if(x<b.x||y<b.y||x>=b.x+b.width||y>=b.y+b.height)return null;
    const left=x-a.x,right=a.x+a.width-x,top=y-a.y,bottom=a.y+a.height-y;
    const dx=Math.min(left,right),dy=Math.min(top,bottom);
    if(Math.min(dx,dy)>10)return null;
    const h=left<right?'left':'right',v=top<bottom?'up':'down';
    let bounds,ratio;
    if(dx<=64&&dy<=64){
      bounds=region(region(a,h,.5),v,.5);ratio=25;
    }else{
      const horizontal=dx<dy,side=horizontal?h:v;
      const length=horizontal?a.width:a.height;
      const share=portion(horizontal?top/a.height:left/a.width);
      // Compact snapped windows can be smaller than normal manually resized windows.
      const actual=Math.min(1,Math.max(share,(horizontal?320:260)/length));
      bounds=region(a,side,actual);ratio=Math.round(100*actual);
    }
    for(const k of ['x','y','width','height'])bounds[k]=Math.round(bounds[k]);
    bounds.x=Math.min(bounds.x,a.x+a.width-bounds.width);bounds.y=Math.min(bounds.y,a.y+a.height-bounds.height);
    return {bounds,ratio};
  }
  return {portion,region,desktop};
})();
if(typeof module!=='undefined')module.exports=snapGeometry;
