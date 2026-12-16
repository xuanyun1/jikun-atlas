'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..'),ID=/^[a-f0-9]{24}$/;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,24);
const missing=()=>Object.assign(Error('未找到本地存档'),{code:'ARCHIVE_NOT_FOUND'});
function validName(value){if(typeof value!=='string'||!value.trim()||value.trim().length>64||/[\x00-\x1f\x7f]/.test(value))throw Object.assign(Error('存档名需为1至64个字符，不能含控制字符'),{code:'INVALID_REQUEST'});return value.trim();}
function createArchiveStore({snapshots=require('./snapshots.cjs'),directory=path.join(ROOT,'data','archives')}={}){
  const file=path.join(path.resolve(directory),'index.json');
  const read=()=>{try{const data=JSON.parse(fs.readFileSync(file,'utf8'));return data.version===1&&data.entries?data:{version:1,entries:{}};}catch(error){if(error.code==='ENOENT')return{version:1,entries:{}};throw error;}};
  function write(data){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+process.pid+'.tmp';try{fs.writeFileSync(temp,JSON.stringify(data,null,2),{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
  const roomKey=m=>[m.deviceId,m.roomId||m.id,m.levelType??''].join(':');
  function collect(){
    const all=snapshots.listAllSnapshots?snapshots.listAllSnapshots():snapshots.listSnapshots(),visible=snapshots.listSnapshots(),book=read(),known=new Map(),groups=new Map();
    for(const map of all)if(ID.test(map.archiveGroupId||''))known.set(roomKey(map),map.archiveGroupId);
    const groupId=m=>ID.test(m.archiveGroupId||'')?m.archiveGroupId:known.get(roomKey(m))||digest('archive:'+roomKey(m));
    for(const map of all){const id=groupId(map);if(!groups.has(id))groups.set(id,{id,refs:[],layers:[]});groups.get(id).refs.push(map);}
    for(const map of visible){const id=groupId(map),group=groups.get(id);if(group)group.layers.push(map);}
    const result=[];
    for(const group of groups.values()){
      if(!group.layers.length||book.entries[group.id]?.deletedAt)continue;
      const saved=book.entries[group.id]||{},latest=[...group.layers].sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt))[0];
      const gameNamed=[...group.refs].filter(m=>m.gameArchiveName).sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt))[0];
      const gameName=gameNamed?.gameArchiveName||saved.gameName||null;
      const home=group.layers.every(l=>l.layer==='home');
      const name=saved.nameOverride||gameName||(home?'家园':'名称待识别的存档');
      const layers=[...group.layers].sort((a,b)=>({surface:0,home:0,unknown:1,underground:2}[a.layer]??3)-({surface:0,home:0,unknown:1,underground:2}[b.layer]??3));
      result.push({...group,name,gameName,nameSource:saved.nameOverride?'user':gameName?(gameNamed?.archiveNameSource||saved.gameNameSource||'game'):home?'game-home':'unknown',deviceId:latest.deviceId,deviceName:latest.deviceName,capturedAt:latest.capturedAt,layers,hasSurface:layers.some(l=>l.layer==='surface'||l.layer==='home'),hasUnderground:layers.some(l=>l.layer==='underground'),entityCount:layers.reduce((n,l)=>n+(l.entityCount||0),0)});
    }
    return result.sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt));
  }
  const publicArchive=group=>{const{refs,...archive}=group;return archive;};
  const listArchives=()=>collect().map(publicArchive);
  function get(id){if(!ID.test(id))throw missing();const archive=collect().find(a=>a.id===id);if(!archive)throw missing();return archive;}
  function renameArchive(id,name){const archive=get(id),book=read();book.entries[id]={...book.entries[id],nameOverride:validName(name),updatedAt:new Date().toISOString()};write(book);return publicArchive({...archive,name:book.entries[id].nameOverride,nameSource:'user'});}
  function registerGameName(id,name,source='game-memory'){get(id);const book=read();book.entries[id]={...book.entries[id],gameName:validName(name),gameNameSource:source,deletedAt:null};write(book);return listArchives().find(a=>a.id===id);}
  function registerScan(world){const id=ID.test(world.archiveGroupId||'')?world.archiveGroupId:digest('archive:'+roomKey(world)),book=read(),previous=book.entries[id]||{};book.entries[id]=previous.deletedAt?{gameName:previous.gameName,gameNameSource:previous.gameNameSource,deletedAt:null}:{...previous,deletedAt:null};if(world.gameArchiveName){book.entries[id].gameName=validName(world.gameArchiveName);book.entries[id].gameNameSource=world.archiveNameSource||'game-memory';}write(book);return listArchives().find(a=>a.id===id)||null;}
  function deleteArchive(id){const archive=get(id),book=read();if(!snapshots.trashSnapshots)throw Error('本地地图回收功能不可用');const result=snapshots.trashSnapshots(archive.refs.map(r=>r.id));book.entries[id]={...book.entries[id],deletedAt:new Date().toISOString(),deletedName:archive.name,recycleDirectory:result.directory};write(book);return{deleted:true,id,movedMaps:result.count};}
  function exportArchive(id){const archive=get(id);return{format:'fullmapvision-archive',version:1,exportedAt:new Date().toISOString(),archive:publicArchive(archive),maps:archive.layers.map(layer=>snapshots.readSnapshot(layer.deviceId,layer.id))};}
  return{listArchives,renameArchive,deleteArchive,exportArchive,registerGameName,registerScan,getArchive:id=>publicArchive(get(id))};
}
module.exports={createArchiveStore,validName};
