const test=require('node:test'),assert=require('node:assert/strict');
const box={x:150,y:30,width:1200,height:900};
test('five ratios follow the edge, retaining six pixels for divider',()=>{
 const {portion,region}=require('../build/plugin-preview/snap.js');
 for(const [i,f] of [1/4,1/3,1/2,2/3,3/4].entries()){
  assert.equal(portion([.09,.24,.5,.76,.91][i]),f);
  for(const edge of ['left','right','up','down']){
   const rect=region(box,edge,f,6);const horizontal=['left','right'].includes(edge);
   assert.equal(rect.width,horizontal?box.width*f-3:box.width);
   assert.equal(rect.height,horizontal?box.height:box.height*f-3);
   if(edge==='right')assert.equal(rect.x+rect.width,1350);
   if(edge==='down')assert.equal(rect.y+rect.height,930);
  }
 }
});
test('monitor work area excludes taskbar, handles negative coordinates, corners and center',()=>{
 const {desktop}=require('../build/plugin-preview/snap.js');
 const display={bounds:{x:-1800,y:-80,width:1800,height:1240},workArea:{x:-1800,y:-80,width:1800,height:1200}};
 const hit=(x,y)=>desktop({x,y},display);
 assert.equal(hit(-900,500),null);assert.equal(hit(800,500),null);
 assert.deepEqual(hit(-1800,520).bounds,{x:-1800,y:-80,width:900,height:1200});
 assert.deepEqual(hit(-1,210).bounds,{x:-600,y:-80,width:600,height:1200});
 assert.deepEqual(hit(-1,1159).bounds,{x:-900,y:520,width:900,height:600});
 assert.deepEqual(hit(-900,1119).bounds,{x:-1800,y:520,width:1800,height:600});
 assert.deepEqual(hit(-1800,-80).bounds,{x:-1800,y:-80,width:900,height:600});
 const normal={x:0,y:0,width:1536,height:840};
 assert.equal(desktop({x:1,y:90},{bounds:normal,workArea:normal}).bounds.width,384);
 assert.equal(desktop({x:400,y:1},{bounds:normal,workArea:normal}).bounds.height,280);
});
