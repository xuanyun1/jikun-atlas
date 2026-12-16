'use strict';
// Decode a copied IL2CPP TileInfo[,] allocation. This module performs no process access.
const definitions = require('./ground-definitions.json');
const names = new Map(definitions.map(item => [item.value, item.name]));
const labels = { IMPASSABLE:'界外',ROAD:'道路',ROCKY:'岩地',DIRT:'泥地',SAVANNA:'稀树草原',GRASS:'草地',FOREST:'森林',MARSH:'沼泽',WEB:'蛛网地',WOODFLOOR:'木地板',CARPET:'地毯',CHECKER:'棋盘地',CAVE:'洞穴',FUNGUS:'蘑菇地',SINKHOLE:'塌陷地',UNDERROCK:'岩石地',MUD:'泥浆地',BRICK:'砖地',DECIDUOUS:'落叶林',DESERT_DIRT:'沙漠',OCEAN_COASTAL:'近海',OCEAN_COASTAL_SHORE:'海岸',OCEAN_SWELL:'海洋',OCEAN_ROUGH:'汹涌海域',OCEAN_BRINEPOOL:'盐池',OCEAN_BRINEPOOL_SHORE:'盐池岸',OCEAN_HAZARDOUS:'危险海域',OCEAN_ICE:'海冰',ICEFIELD:'冰原',BEACH:'沙滩',PEBBLEBEACH:'卵石滩',SHELLBEACH:'贝壳滩',FARMING_SOIL:'耕地',ROAD_SHOULDER:'路肩',NO_PICTURE:'无贴图地形',TEST_TILE:'测试地形' };
function color(name) {
  if (name==='IMPASSABLE') return '#172b31';
  if (/OCEAN|BRINE/.test(name)) return /SHORE/.test(name)?'#467b89':/ICE/.test(name)?'#a4c5ce':'#315e73';
  if (/FOREST|DECIDUOUS|BAMBOO/.test(name))return '#47674a';
  if (/MARSH|MUD|FUNGUS|CAVE/.test(name))return '#77716b';
  if (/SAVANNA|GRASS|LAWN/.test(name))return '#8c9a62';
  if (/DESERT|BEACH|SAND/.test(name))return '#c5b47e';
  if (/ICE|SNOW/.test(name))return '#c0d2d3';
  if (/ROCK|STONE|PEBBLE/.test(name))return '#94998f';
  if (/ROAD|PATH/.test(name))return '#c7af84';
  if (/WOOD|CARPET|BRICK|FLOOR|CHECKER|TILE/.test(name))return '#a59170';
  return '#89967b';
}
function paletteFor(codes) {
  return Object.fromEntries([...codes].sort((a,b)=>a-b).map(code=>{
    const name=names.get(code);
    return [code,{color:color(name||''),label:name?(labels[name]||name):'地形 '+code,name:name||null,semanticConfidence:name?'compiled-enum':'unknown'}];
  }));
}
function safeCount(value, label) {
  if(!Number.isSafeInteger(value)||value<1||value>16_777_216)throw Error('无效'+label);
  return value;
}
function readArrayBounds(bounds) {
  if(!Buffer.isBuffer(bounds)||bounds.length<32)throw Error('缺少二维数组边界');
  const first=Number(bounds.readBigUInt64LE(0)),second=Number(bounds.readBigUInt64LE(16));
  const lower0=bounds.readInt32LE(8),lower1=bounds.readInt32LE(24);
  safeCount(first,'数组维度');safeCount(second,'数组维度');
  if(lower0!==0||lower1!==0)throw Error('暂不支持非零下标二维数组');
  return {first,second,lower0,lower1};
}
function decodeTileInfoGrid(input, widthArg, heightArg, extra={}) {
  let data,header,bounds,metadata,order,width,height;
  if(Buffer.isBuffer(input)) {
    data=input;width=widthArg;height=heightArg;metadata=extra.metadata||extra;order=extra.dimensionOrder||metadata.dimensionOrder||'xy';
  } else {
    ({data,header,bounds}=input||{});metadata=input?.metadata||{};order=input?.dimensionOrder||metadata.dimensionOrder||'xy';
    const dimensions=readArrayBounds(bounds);
    width=order==='xy'?dimensions.first:dimensions.second;
    height=order==='xy'?dimensions.second:dimensions.first;
  }
  if(!['xy','yx'].includes(order))throw Error('未知二维数组顺序');
  safeCount(width,'地图宽度');safeCount(height,'地图高度');const count=safeCount(width*height,'格子数量');
  if(!Buffer.isBuffer(data)||data.length!==count*32)throw Error('TileInfo 数据长度与地图尺寸不一致');
  if(header) {
    if(!Buffer.isBuffer(header)||header.length<32)throw Error('二维数组头不完整');
    if(Number(header.readBigUInt64LE(24))!==count)throw Error('二维数组元素总数与边界不一致');
  }
  const tiles=new Array(count),hashes=new Array(count),roadCells=[],previewCells=[],codes=new Set();let invalidFlags=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const source=order==='xy'?(x*height+y):(y*width+x),p=source*32,index=y*width+x;
    const value=data.readInt32LE(p),hash=data.readInt32LE(p+4),road=data[p+24],preview=data[p+25];
    if(road>1||preview>1)invalidFlags++;
    tiles[index]=value;hashes[index]=hash;codes.add(value);
    if(road===1)roadCells.push(index);if(preview===1)previewCells.push(index);
  }
  if(invalidFlags)throw Error('TileInfo 布尔字段无效，数组布局或读取内容不一致');
  const tileSize=Number(metadata.tileSize)>0?Number(metadata.tileSize):4;
  return {
    id:String(metadata.id||'live-'+Date.now()),name:String(metadata.name||'当前世界快照'),label:String(metadata.label||metadata.name||'当前世界快照'),kind:'snapshot',
    source:{type:'runtime-snapshot',...metadata.source},capturedAt:metadata.capturedAt||new Date().toISOString(),
    width,height,tiles,palette:paletteFor(codes),entities:[],entityCount:0,routes:[],roadCells,previewCells,
    coordinateSystem:{tileSize,originX:-(width*tileSize)/2,originZ:-(height*tileSize)/2,rowOrder:'y*width+x',northDirection:'positive-z',confidence:'inferred',note:'原生二维数组按 x,z 索引转换；世界坐标原点及每格4单位仍需地标校准。'},
    formatConfidence:{terrain:'native-layout-validated',elementSize:32,gridOrientation:'inferred-'+order,dimensionOrder:order,tileMeaning:'compiled-GROUND-enum',entityPositions:'not-captured',note:'来自实际进程二维地形数组；尚未采集动态实体，地标和坐标需独立校准。'},
    stats:{tileTypes:codes.size,roadTiles:roadCells.length,previewTiles:previewCells.length,knownGroundTiles:tiles.filter(code=>names.has(code)).length,hashDistinct:new Set(hashes).size},
    limitations:['地形取自客户端当时已经加载的内存数据。','此快照尚未包含动态实体或后续服务器变化。'],
  };
}
module.exports={decodeTileInfoGrid,readArrayBounds,paletteFor,groundDefinitions:definitions};
