/** Tab-local presentation only. Never cache credentials, messages, or permission evidence. */
export const matrixChatCacheKey='zenith.hub.matrix-ui.v1';
export function matrixChatStorage(){try{return window.sessionStorage;}catch{return {getItem:()=>null,setItem:()=>{}};}}
const schema='zenith.hub-matrix-ui.v1',maxAge=86400000;
const text=(v,max=512)=>typeof v==='string'?v.slice(0,max):'';
const roomId=v=>typeof v==='string'&&/^![^\s:]+:[^\s]+$/.test(v)&&v.length<=512;
const userId=v=>typeof v==='string'&&/^@[^\s:]+:[^\s]+$/.test(v)&&v.length<=512;
export function matrixChatAccountKey(i){return [i.instanceId,i.endpoint||'',i.account?.userId||'unsigned',i.account?.deviceId||''].map(encodeURIComponent).join('/');}
function selection(value){return value&&typeof value.accountKey==='string'&&value.accountKey.length<=2048&&(value.roomId===null||roomId(value.roomId))&&(value.spaceId===null||roomId(value.spaceId))?{accountKey:value.accountKey,roomId:value.roomId,spaceId:value.spaceId}:null;}
function hiddenHistory(value){return Object.fromEntries(Object.entries(value&&typeof value==='object'&&!Array.isArray(value)?value:{}).slice(-20).filter(([key,ids])=>key.length<=3000&&Array.isArray(ids)).map(([key,ids])=>[key,[...new Set(ids.filter(id=>typeof id==='string'&&id.startsWith('$')&&id.length<=1024&&!/[\x00-\x1f]/.test(id)))].slice(-100)]));}
function accounts(rows){return (Array.isArray(rows)?rows:[]).slice(0,20).filter(a=>a&&/^[a-z][a-z0-9-]{0,47}$/.test(a.instanceId)&&userId(a.userId)&&typeof a.key==='string'&&a.key.length<=2048&&!['disabled','sign-in-required'].includes(a.state)).map(a=>({
 instanceId:a.instanceId,key:a.key,label:text(a.label,200),userId:a.userId,state:'cached',message:'Showing saved rooms while the connection is checked.',settingsHref:'/settings?matrix='+encodeURIComponent(a.instanceId),complete:false,invitations:null,invitationRooms:[],directState:a.directState==='verified'?'verified':'unverified',
 rooms:(Array.isArray(a.rooms)?a.rooms:[]).slice(0,100).filter(r=>r&&roomId(r.id)&&typeof r.encrypted==='boolean').map(r=>({id:r.id,name:text(r.name,200)||r.id,topic:text(r.topic,2000),encrypted:r.encrypted,openHref:'https://matrix.to/#/'+encodeURIComponent(r.id),directWith:(Array.isArray(r.directWith)?r.directWith:[]).filter(userId).slice(0,50)})),
 spaces:(Array.isArray(a.spaces)?a.spaces:[]).slice(0,100).filter(s=>s&&roomId(s.id)).map(s=>({id:s.id,name:text(s.name,200)||s.id,children:(Array.isArray(s.children)?s.children:[]).filter(roomId).slice(0,100)}))
 }));}
export function readMatrixChatCache(storage,now=Date.now()){
 try{const raw=storage.getItem(matrixChatCacheKey);if(!raw||raw.length>1000000)return null;const v=JSON.parse(raw);if(v.schema!==schema)return null;
 const age=now-v.savedAt,valid=Number.isFinite(age)&&age>=-5000&&age<=maxAge;
 return {schema,savedAt:valid?v.savedAt:0,pinned:v.pinned===true,selection:selection(v.selection),recipient:selection(v.recipient),hiddenHistory:hiddenHistory(v.hiddenHistory),model:{loading:false,error:'',accounts:valid?accounts(v.model?.accounts):[]}};
 }catch{return null;}
}
export function writeMatrixChatCache(storage,patch,now=Date.now()){
 try{const old=readMatrixChatCache(storage,now)||{savedAt:0,pinned:false,selection:null,recipient:null,hiddenHistory:{},model:{accounts:[]}},next={schema,...old};
 if(Object.hasOwn(patch,'model')){next.model={loading:false,error:'',accounts:accounts(patch.model?.accounts)};next.savedAt=patch.model?.accounts?.some(a=>['verified','partial'].includes(a.state))?now:old.savedAt||(next.model.accounts.length?now:0);}
 if(Object.hasOwn(patch,'selection'))next.selection=selection(patch.selection);
 if(Object.hasOwn(patch,'hiddenHistory'))next.hiddenHistory=hiddenHistory(patch.hiddenHistory);
 if(Object.hasOwn(patch,'recipient'))next.recipient=selection(patch.recipient);
 if(Object.hasOwn(patch,'pinned'))next.pinned=patch.pinned===true;
 const raw=JSON.stringify(next);if(raw.length<=1000000&&raw!==storage.getItem(matrixChatCacheKey))storage.setItem(matrixChatCacheKey,raw);
 }catch{/* Storage restrictions must not prevent normal chat. */}
}
/** A stale directory is browseable, never a replacement for server-side admission. */
export function retainMatrixChatModel(current,previous,snapshot){
 if(!snapshot&&previous?.accounts?.length)return {...current,accounts:accounts(previous.accounts)};
 return {...current,accounts:current.accounts.map(a=>{
  if(!['stale','unavailable','cached'].includes(a.state)||a.rooms.length||a.spaces.length)return a;
  const i=(Array.isArray(snapshot?.instances)?snapshot.instances:[]).find(i=>i&&matrixChatAccountKey(i)===a.key),v=i?.view;
  const matching=i?.enabled!==false&&i?.account?.endpoint===i?.endpoint&&i?.account?.userId===a.userId&&(!v?.account||(v.account.userId===i.account.userId&&v.account.deviceId===i.account.deviceId))&&(!v?.endpoint||v.endpoint===i.endpoint)&&!['expired','permission-denied','sign-in-required'].includes(v?.authentication);
  const prior=matching&&previous?.accounts?.find(p=>p.key===a.key);
  return prior?{...accounts([prior])[0],message:current.error?'Could not refresh. Showing saved rooms.':'Showing saved rooms while the connection is checked.'}:a;
 })};
}
