'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MapRenderIndex=api;})(globalThis,function(){
  function build(entities,positionOf=e=>e._position,cellSize=32){
    const buckets=new Map(),records=[];
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const entity of entities){const p=positionOf(entity);if(!p||!Number.isFinite(p.tileX)||!Number.isFinite(p.tileY))continue;const x=Math.floor(p.tileX/cellSize),y=Math.floor(p.tileY/cellSize),key=x+','+y,record={entity,x:p.tileX,y:p.tileY,order:records.length};records.push(record);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(record);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
    function query(bounds){
      if(!records.length)return[];
      const x0=Math.max(minX,Math.floor(bounds.left/cellSize)),y0=Math.max(minY,Math.floor(bounds.bottom/cellSize)),x1=Math.min(maxX,Math.floor(bounds.right/cellSize)),y1=Math.min(maxY,Math.floor(bounds.top/cellSize));
      if(x0>x1||y0>y1)return[];
      const inside=r=>r.x>=bounds.left&&r.x<=bounds.right&&r.y>=bounds.bottom&&r.y<=bounds.top;
      if((x1-x0+1)*(y1-y0+1)>=buckets.size)return records.filter(inside).map(r=>r.entity);
      const found=[];for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)for(const record of buckets.get(x+','+y)||[])if(inside(record))found.push(record);
      return found.sort((a,b)=>a.order-b.order).map(r=>r.entity);
    }
    return{query,count:records.length,bucketCount:buckets.size};
  }
  return{build};
});
