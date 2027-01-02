'use strict';
// Red highlight for the three marble statue bases used by the Shadow Pieces
// ("暗影三基佬"). The three bases (knight / bishop / rook) spawn together and
// accept the corresponding suspicious marbles. Both the broken-base prefabs
// and their intact *body variants belong to the same summoning set.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.MapEntityHighlights=api;
})(globalThis,function(){
  const KEY='shadow-trio-base';
  const LABEL='暗影三基佬基座';
  const COLOR='#d92b36';
  const PREFABS=Object.freeze({
    sculpture_knight:'骑士',
    sculpture_knightbody:'骑士',
    sculpture_bishop:'主教',
    sculpture_bishopbody:'主教',
    sculpture_rook:'战车',
    sculpture_rookbody:'战车',
  });
  const prefabOf=entity=>String(typeof entity==='string'?entity:entity?.prefab||entity?.type||'');
  function pieceFor(entity){
    const prefab=prefabOf(entity);
    return Object.prototype.hasOwnProperty.call(PREFABS,prefab)?PREFABS[prefab]:'';
  }
  function forEntity(entity){
    const piece=pieceFor(entity);
    if(!piece)return null;
    return Object.freeze({key:KEY,label:LABEL,color:COLOR,piece,prefab:prefabOf(entity)});
  }
  const isShadowBase=entity=>!!forEntity(entity);
  function noteFor(entity){
    const highlight=forEntity(entity);
    return highlight?`红色标记：暗影三基佬的${highlight.piece}雕像基座。`:'';
  }
  function count(entities){
    let total=0;
    for(const entity of Array.isArray(entities)?entities:[])if(isShadowBase(entity))total++;
    return total;
  }
  return {KEY,LABEL,COLOR,PREFABS,prefabOf,pieceFor,forEntity,isShadowBase,noteFor,count};
});
