'use strict';
// A legend row describes a display type; its entities retain their own source,
// position and identity. Selecting a row therefore selects every prefab variant.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.MapEntityGroups=api;
})(globalThis,function(){
  const own=(object,key)=>Object.prototype.hasOwnProperty.call(object||{},key);
  const prefabFor=entity=>String(entity.prefab||entity.iconName||entity.type||'unknown');
  const clean=value=>String(value||'').trim().replace(/\s+/g,' ');
  const categoryFor=entry=>clean(entry.category)||'other';
  const knownLabel=label=>/[\u3400-\u9fff]/.test(label)&&!/^未识别/.test(label);
  const origin=entity=>entity.observationType||(entity.source==='loaded-scene-object'?'current-scan':'cached-layout');
  function marblePart(prefab){
    const match=prefab.match(/^sculpture_(knight|bishop|rook)(head|nose|body)?$/);
    return match?'sculpture_'+match[1]+(match[2]==='body'?'':match[2]||''):'';
  }
  function keyFor(entity,entry){
    const prefab=prefabFor(entity),label=clean(entry.label)||'未识别物件',category=categoryFor(entry);
    if(!knownLabel(label))return'prefab:'+encodeURIComponent(category)+':'+encodeURIComponent(prefab);
    // Head/nose pieces and the corresponding bases remain separate even when
    // an older language table calls all of them "可疑的大理石".
    const part=marblePart(prefab);
    const role=/spawn|刷新点/.test(category)||/(?:^|_)spawner(?:_|$)|nesting_ground/.test(prefab)?'spawn':'object';
    return'legend:'+encodeURIComponent(category)+':'+encodeURIComponent(label)+':'+role+(part?':'+part:'');
  }
  function build(entities,{describe=entity=>({label:entity.label||entity.name,category:entity.category,iconName:entity.iconName,defaultSelected:entity.defaultSelected}),source=origin}={}){
    const groups=new Map();
    for(const entity of entities||[]){
      const entry=describe(entity)||{},prefab=prefabFor(entity),key=keyFor(entity,entry);
      let group=groups.get(key);
      if(!group){
        group={key,label:clean(entry.label)||'未识别物件',category:categoryFor(entry),iconName:entry.iconName||entity.iconName||prefab,defaultSelected:!!entry.defaultSelected,prefabs:[],entities:[],count:0,current:0,cached:0,sourceCounts:{'current-scan':0,'cached-layout':0},_prefabs:new Set()};
        groups.set(key,group);
      }
      group._prefabs.add(prefab);group.entities.push(entity);group.count++;
      group.defaultSelected||=!!entry.defaultSelected;
      const observation=source(entity)==='current-scan'?'current-scan':'cached-layout';
      group.sourceCounts[observation]++;
      if(observation==='current-scan')group.current++;else group.cached++;
    }
    const result=[...groups.values()];
    for(const group of result){
      group.prefabs=[...group._prefabs].sort();delete group._prefabs;
      group.searchText=[group.label,group.category,...group.prefabs].join(' ').toLocaleLowerCase();
    }
    return result.sort((a,b)=>Number(b.defaultSelected)-Number(a.defaultSelected)||a.label.localeCompare(b.label,'zh-CN')||a.key.localeCompare(b.key));
  }
  function enabled(group,prefs={}){
    const types=prefs.types||{},categories=prefs.categories||{};
    if(typeof types[group.key]==='boolean')return types[group.key];
    // Old selections were stored by native prefab. Preserve an intentional
    // selection when previously independent variants collapse into one row.
    const previous=group.prefabs.filter(prefab=>typeof types[prefab]==='boolean');
    if(previous.length)return previous.some(prefab=>types[prefab]);
    if(own(categories,group.category))return!!categories[group.category];
    if(group.categoryLabel&&own(categories,group.categoryLabel))return!!categories[group.categoryLabel];
    return prefs.mode==='all'||(prefs.mode||'default')==='default'&&!!group.defaultSelected;
  }
  function clearOverride(prefs,group){
    if(!prefs.types)return prefs;
    delete prefs.types[group.key];
    for(const prefab of group.prefabs)delete prefs.types[prefab];
    return prefs;
  }
  function setEnabled(prefs,group,value){
    clearOverride(prefs,group);prefs.types||={};prefs.types[group.key]=!!value;
    return prefs;
  }
  function selection(groups,prefs){
    const keys=new Set(),prefabs=new Set();
    for(const group of groups)if(enabled(group,prefs)){
      keys.add(group.key);for(const prefab of group.prefabs)prefabs.add(prefab);
    }
    return{keys,prefabs};
  }
  return{build,keyFor,enabled,setEnabled,clearOverride,selection};
});
