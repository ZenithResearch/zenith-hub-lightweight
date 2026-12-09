/** Read-only projections. The owner APIs and their validators remain authoritative. */
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'&&v.length>0;
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const unavailable=note=>({state:'unavailable',items:[],note});
export function dashboardRequests(value,isRequestsModel){
 if(value?.schema!=='zenith.hub-inboxes.v2'||!text(value.csrf)||!isRequestsModel(value)
  ||!value.records.every(r=>timestamp(r.receivedAt)))return unavailable('Recent requests could not be validated. Open Requests to check intake.');
 return {state:'available',items:[...value.records].sort((a,b)=>Date.parse(b.receivedAt)-Date.parse(a.receivedAt)).slice(0,6).map(r=>({id:r.id,title:r.command.payload.summary,context:r.inboxLabel,state:r.status?.request_state||r.state,at:r.receivedAt,href:'/hub/requests?request='+encodeURIComponent(r.id)})),
  note:value.hasMore?'Showing recent records in the current intake observation. Open Requests for more.':undefined};
}
export async function dashboardCases({read,isCasesModel,caseViewScope,clock=Date.now,signal}){
 const directory=await read({},signal);
 if(directory?.schema!=='zenith.hub-cases-directory.v1'||!text(directory.workspaceId)||!Array.isArray(directory.sources)||directory.sources.length>100
  ||!directory.sources.every(s=>object(s)&&object(s.store)&&typeof s.sourceKey==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(s.sourceKey)))throw Error('invalid_dashboard_cases');
 const sources=directory.sources.map(s=>({key:s.sourceKey,label:s.label,kind:s.kind,storeId:s.store.storeId,datasetEpoch:s.store.datasetEpoch,state:s.state==='needs-access'?'needs-access':'checking'}));
 if(!isCasesModel({sources,scope:null,page:null,detail:null}))throw Error('invalid_dashboard_cases');
 if(!sources.length)return {until:null,section:{state:'available',items:[],note:'No Case sources are registered. Open Cases to review Service connections.'}};
 const source=sources.find(s=>s.key===directory.defaultSourceKey);
 if(!source||source.state==='needs-access')return {until:null,section:{state:'access-required',items:[],note:'Choose an admitted Service reader in Cases to view its open work.'}};
 const access=await read({source:source.key,operation:'scope'},signal);
 if(access?.schema!=='zenith.hub-cases-scope.v1'||!object(access.scope)||access.scope.workspaceId!==directory.workspaceId
  ||!Number.isSafeInteger(access.admittedUntil)||access.admittedUntil<=clock()
  ||!isCasesModel({sources,scope:access.scope,page:null,detail:null})||access.scope.sourceKey!==source.key)throw Error('invalid_dashboard_cases');
 const observation=await read({source:source.key,operation:'list',state:'open',limit:'6'},signal);
 if(observation?.schema!=='zenith.hub-cases-observation.v1'||observation.operation!=='case.list'||!object(observation.result)||!object(observation.result.data)
  ||caseViewScope(observation.scope)!==caseViewScope(access.scope)||access.admittedUntil<=clock())throw Error('invalid_dashboard_cases');
 const d=observation.result.data;
 if(!Array.isArray(d.rows)||d.rows.length>6||!d.rows.every(c=>object(c)&&typeof c.id==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(c.id)&&c.state==='open'))throw Error('invalid_dashboard_cases');
 const rows=d.rows.map(c=>({id:c.id,serviceRequestId:c.service_request_id,obligation:c.obligation,state:c.state,version:c.version,createdAt:c.created_at,updatedAt:c.updated_at,currentPlanRevisionId:c.current_plan_revision_id}));
 const model={sources,scope:access.scope,page:{rows,nextCursor:d.next_cursor,visibilityRevision:d.visibility_revision,coverage:'authorized_scope',observedAt:observation.result.observed_at},detail:null};
 if(!isCasesModel(model))throw Error('invalid_dashboard_cases');
 return {until:access.admittedUntil,section:{state:'available',items:rows.map(c=>({id:c.id,title:c.obligation,context:source.label,state:c.state,at:c.updatedAt,href:'/hub/cases/'+encodeURIComponent(source.key)+'/'+encodeURIComponent(c.id)})),
  note:'Authorized page from '+source.label+'. Open Cases for other sources'+(d.next_cursor?' and more results.':'.')}};
}
