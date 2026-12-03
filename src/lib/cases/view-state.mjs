/** Non-sensitive navigation preferences only; never Case content or authority. */
export const defaultCasesView=()=>({sourceKey:'',selectedCaseId:'',stateFilter:'all',section:'overview'});
const fields=['sourceKey','selectedCaseId','stateFilter','section'];
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const workspace=v=>typeof v==='string'&&v.length>0&&v.length<=1024&&v.isWellFormed()&&!/[\u0000-\u001f\u007f]/.test(v);
const source=v=>v===''||typeof v==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(v);
const caseId=v=>v===''||typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const valid=v=>closed(v,fields)&&source(v.sourceKey)&&caseId(v.selectedCaseId)&&['all','open','planned','closed'].includes(v.stateFilter)&&['overview','progress','plan','activity','evidence'].includes(v.section);
const key=id=>'zenith:cases:view:v1:'+encodeURIComponent(id);
export function readCasesView(storage,workspaceId){
 if(!workspace(workspaceId))return defaultCasesView();
 try{
  const bytes=storage.getItem(key(workspaceId));if(!bytes||bytes.length>4096)return defaultCasesView();
  const v=JSON.parse(bytes);if(!closed(v,['schema','workspaceId','view'])||v.schema!=='zenith.hub-cases-view.v1'||v.workspaceId!==workspaceId||!valid(v.view))return defaultCasesView();
  return structuredClone(v.view);
 }catch{return defaultCasesView();}
}
export function saveCasesView(storage,workspaceId,view){
 if(!workspace(workspaceId)||!valid(view))throw Error('invalid_case_view');
 try{storage.setItem(key(workspaceId),JSON.stringify({schema:'zenith.hub-cases-view.v1',workspaceId,view}));return true;}catch{return false;}
}
export function selectCaseSource(view,sourceKey){
 if(!valid(view)||!source(sourceKey))throw Error('invalid_case_view');
 return view.sourceKey===sourceKey?structuredClone(view):{...view,sourceKey,selectedCaseId:'',section:'overview'};
}
export function restoreCasesView(saved,{sourceKey='',caseId:requestedCase='',defaultSourceKey=''}={}){
 if(!valid(saved)||!source(sourceKey)||!source(defaultSourceKey)||!caseId(requestedCase))throw Error('invalid_case_view');
 const selectedSource=sourceKey||saved.sourceKey||defaultSourceKey;
 // An explicit source-only route requests its directory, never a saved Case
 // from that source or another source with an equal native ID.
 const selectedCase=requestedCase||(!sourceKey&&saved.sourceKey===selectedSource?saved.selectedCaseId:'');
 return {...saved,sourceKey:selectedSource,selectedCaseId:selectedCase,section:selectedSource===saved.sourceKey&&selectedCase===saved.selectedCaseId?saved.section:'overview'};
}
