'use strict';
(function(root,factory){const policy=factory();if(typeof module==='object'&&module.exports)module.exports=policy;else root.MapEntityFilters=policy;})(globalThis,function(){
  const categories=Object.freeze([
    {id:'flowers',label:'花'},
    {id:'grass',label:'草与树苗'},
    {id:'trees',label:'普通树木'},
    {id:'stones',label:'普通石料与燧石'},
    {id:'forage',label:'常见采集物'}
  ]);
  const names={
    flowers:['flower','flower_evil','flower_rose','petals','petals_evil','arctic_flower'],
    grass:['grass','cutgrass','grass_tall','dug_grass','reeds','cutreeds','sapling','dug_sapling','twigs','broken_grass04','withered_grass_home','arctic_grass02','sapling_moon','marsh_bush','burnt_marsh_bush','crane_bamboo','catcooman_wheatgrass'],
    trees:['evergreen','evergreen_sparse','deciduoustree','twiggytree','marsh_tree','palmconetree','mushtree_tall','mushtree_medium','mushtree_small','log','pinecone','acorn','oceantree','moon_tree','moon_tree_short','moon_tree_normal','moon_tree_tall','moon_tree_blossom_worldgen','deciduoustree_stump','driftwood_log'],
    stones:['rocks','flint','rock1','rock2','nitre','goldnugget','rock_flintless','rock_flintless_med','rock_flintless_low','rock_ice','seastack'],
    forage:['berrybush','berrybush2','dug_berrybush','dug_berrybush2','berries','berries_juicy','berrybush_juicy','carrot','carrot_planted','red_mushroom','green_mushroom','blue_mushroom','seeds','cactus','withered_berry_home','crane_bambooshoots','bullkelp_plant','bullkelp_beachedroot']
  };
  const lookup=new Map(Object.entries(names).flatMap(([category,prefabs])=>prefabs.map(prefab=>[prefab,category])));
  const keyFor=entity=>String(entity.prefab||entity.iconName||entity.type||'其他');
  function categoryFor(entity){
    if(entity.specialKind||entity.special===true)return null;
    return lookup.get(keyFor(entity).toLowerCase())||null;
  }
  function preferences(value){
    const result={mode:['default','all','none'].includes(value?.mode)?value.mode:'default',categories:Object.create(null),types:Object.create(null)};
    for(const [key,enabled]of Object.entries(value?.categories||{}))if(categories.some(c=>c.id===key)&&typeof enabled==='boolean')result.categories[key]=enabled;
    for(const [key,enabled]of Object.entries(value?.types||{}).slice(0,4096))if(key.length<=160&&typeof enabled==='boolean')result.types[key]=enabled;
    return result;
  }
  function enabled(group,prefs){
    if(Object.hasOwn(prefs.types,group.type))return prefs.types[group.type];
    if(group.category&&Object.hasOwn(prefs.categories,group.category))return prefs.categories[group.category];
    return prefs.mode==='all'||prefs.mode!=='none'&&!group.category;
  }
  return Object.freeze({categories,keyFor,categoryFor,preferences,enabled});
});
