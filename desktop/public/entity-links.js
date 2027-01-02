'use strict';
// Fixed teleport links from the world prefab cache. World generation appends
// each wormhole pair and each big-tentacle pair consecutively; capture order
// (prefabOrder when scene and global records are merged, otherwise the prefab
// cache order / native ID order) preserves those pairs. These are not live
// teleporter targets read from the engine, so only the indicated pairs are linked.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.MapEntityLinks=api;
})(globalThis,function(){
  const COLORS=Object.freeze(['#ff6b6b','#4dabf7','#ffd43b','#63e6be','#da77f2','#ffa94d','#66d9e8','#f783ac','#a9e34b','#e599f7']);
  const FAMILIES=Object.freeze([
    Object.freeze({id:'wormhole',label:'虫洞',prefabs:Object.freeze(['wormhole'])}),
    Object.freeze({id:'tentacle',label:'大触手 / 硕大的泥坑',prefabs:Object.freeze(['tentacle_pillar','tentacle_pillar_hole'])}),
  ]);
  const prefabOf=entity=>String(entity?.prefab||entity?.type||'');
  const familyFor=prefab=>FAMILIES.find(family=>family.prefabs.includes(prefab))||null;
  const isLinkable=prefab=>!!familyFor(prefab);
  function nativeId(entity){
    const match=/^world-prefab-(\d+)-/.exec(String(entity?.id||''));
    return match?Number(match[1]):null;
  }
  function ordered(members){
    const indexed=members.map((entity,index)=>({entity,index}));
    if(indexed.length&&indexed.every(({entity})=>Number.isInteger(entity.prefabOrder))){
      return indexed.sort((a,b)=>a.entity.prefabOrder-b.entity.prefabOrder||a.index-b.index).map(item=>item.entity);
    }
    const ids=indexed.map(({entity})=>nativeId(entity));
    if(ids.length&&ids.every(id=>Number.isInteger(id)&&id>0)&&new Set(ids).size===ids.length){
      return indexed.sort((a,b)=>ids[a.index]-ids[b.index]).map(item=>item.entity);
    }
    return members.slice();
  }
  function build(entities){
    const source=Array.isArray(entities)?entities:[];
    const links=[];let colorIndex=0;
    for(const family of FAMILIES){
      const members=ordered(source.filter(entity=>familyFor(prefabOf(entity))===family));
      for(let i=0;i+1<members.length;i+=2){
        links.push({id:family.id+':'+(i/2+1),family:family.id,label:family.label,ordinal:links.length+1,color:COLORS[colorIndex%COLORS.length],a:members[i],b:members[i+1]});
        colorIndex++;
      }
    }
    return links;
  }
  function forEntity(links,entity){
    if(!Array.isArray(links)||!entity)return null;
    for(const link of links)if(link.a===entity||link.b===entity)return link;
    return null;
  }
  function partnerOf(link,entity){
    if(!link||!entity)return null;
    return link.a===entity?link.b:link.b===entity?link.a:null;
  }
  function visibleLinks(links,entities){
    if(!Array.isArray(links)||!links.length)return [];
    const shown=new Set(Array.isArray(entities)?entities:[]);
    return links.filter(link=>shown.has(link.a)&&shown.has(link.b));
  }
  function coord(value){
    const n=Number(value);
    return Number.isFinite(n)?(Math.round(n*10)/10).toFixed(1).replace(/\.0$/,''):'—';
  }
  function noteFor(link,entity){
    const partner=partnerOf(link,entity);
    if(!partner)return '';
    const label=String(partner._label||partner.label||partner.name||familyFor(prefabOf(partner))?.label||prefabOf(partner)||'另一端');
    return `固定连接：与另一处“${label}”（X ${coord(partner.x)}，Z ${coord(partner.z)}）以同色虚线相连。`;
  }
  return {COLORS,FAMILIES,familyFor,isLinkable,build,forEntity,partnerOf,visibleLinks,noteFor};
});
