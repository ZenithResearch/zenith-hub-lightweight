/** Display-only, pre-hydration-scoped Case snapshots. Never authority or command recovery. */
const fields=['workspaceId','sourceKey','storeId','datasetEpoch','viewerId','authorityEpoch'];
const text=value=>typeof value==='string'&&value.length>0&&value.length<=1024&&!/[\u0000-\u001f]/.test(value)&&value.isWellFormed();
export function caseViewScope(scope){
 if(!scope||typeof scope!=='object'||Array.isArray(scope)||Object.keys(scope).length!==fields.length||!fields.every(key=>Object.hasOwn(scope,key)&&text(scope[key])))throw Error('invalid_case_view_scope');
 return JSON.stringify(fields.map(key=>scope[key]));
}
export function createCaseViewCache({validateSnapshot,clock=Date.now,maxAge=1000,retention=60000,maxEntries=32,maxBytes=2*1024**2}={}){
 if(typeof validateSnapshot!=='function'||![maxAge,retention,maxEntries,maxBytes].every(Number.isSafeInteger)||maxAge<0||retention<maxAge||maxEntries<1||maxBytes<1)throw Error('invalid_case_cache_options');
 const entries=new Map();let active=null,epoch=0;
 const copy=value=>structuredClone(value);
 function activate(scope){const key=caseViewScope(scope);if(active!==key){active=key;epoch++;entries.clear();}return key;}
 function clear(){entries.clear();epoch++;}
 function begin(scope,query){
  if(typeof query!=='string'||!query.length||query.length>4096||!query.isWellFormed()||/[\u0000-\u001f]/.test(query))throw Error('invalid_case_view_query');
  const scopeKey=activate(scope);return Object.freeze({scope:copy(scope),scopeKey,query,epoch});
 }
 function commit(ticket,value){
  if(!ticket||ticket.scopeKey!==active||ticket.epoch!==epoch||caseViewScope(ticket.scope)!==active)return false;
  if(!validateSnapshot(value,ticket.scope))throw Error('incompatible_case_snapshot');
  const serialized=JSON.stringify(value);if(serialized===undefined||serialized.length*2>maxBytes){entries.delete(ticket.query);return false;}
  entries.delete(ticket.query);entries.set(ticket.query,{value:copy(value),at:clock(),bytes:serialized.length*2,forcedStale:false});
  const size=()=>[...entries.values()].reduce((total,entry)=>total+entry.bytes,0);
  while(entries.size>maxEntries||size()>maxBytes)entries.delete(entries.keys().next().value);
  return true;
 }
 function peek(scope,query){
  const scopeKey=caseViewScope(scope);if(scopeKey!==active)return null;
  const entry=entries.get(query);if(!entry)return null;
  const age=clock()-entry.at;if(age<0||age>=retention){entries.delete(query);return null;}
  if(!validateSnapshot(entry.value,scope)){clear();return null;}
  entries.delete(query);entries.set(query,entry);
  return {value:copy(entry.value),stale:entry.forcedStale||age>=maxAge,observedAt:entry.at};
 }
 function failed(kind){
  if(['forbidden','revoked','identity-mismatch','scope-changed'].includes(kind)){clear();return;}
  if(kind!=='network')throw Error('invalid_case_read_failure');
  for(const entry of entries.values())entry.forcedStale=true;
 }
 return {activate,begin,commit,peek,failed,clear};
}
