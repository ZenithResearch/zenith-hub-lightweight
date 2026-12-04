"use client";
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {CasesWorkbench} from '@/vendor/zenith-ui/Cases/CasesWorkbench';
import {isCasesModel,type CasesModel,type CasesView,type CasesScope,type CasesSource,type CaseRow,type CaseDetail} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {createCaseViewCache,caseViewScope} from '@/lib/cases/view-cache.mjs';
import {defaultCasesView,readCasesView,restoreCasesView,saveCasesView} from '@/lib/cases/view-state.mjs';
import {visiblePoll} from '@/lib/hub/visible-poll.mjs';
import {CaseGraphInspector} from '@/vendor/zenith-ui/Cases/CaseGraphInspector';
import {CasePlanContent} from '@/vendor/zenith-ui/Cases/CasePlanContent';
import {GeneratedProposalsPanel} from './GeneratedProposalsPanel';
import {InitialReleasePanel,type InitialReleaseView} from './InitialReleasePanel';
import {CaseReplacementStatus} from './CaseReplacementStatus';
import {CasePlanningPanel} from './CasePlanningPanel';
import {useCasePlanContent} from './useCasePlanContent';
import {admitCasePlanContentBinding} from '@/lib/cases/content-state.mjs';
import {isCaseGraphModel,isCaseGraphNodeContent,type CaseGraphNodeContent} from '@/vendor/zenith-ui/Cases/CaseGraphTypes';
import {defaultCaseGraphView,readCaseGraphView,saveCaseGraphView} from '@/lib/cases/graph-view.mjs';
import type {CaseNodeReadResult,RetainedServiceRef} from '@/lib/cases/handling-graph.mjs';
import type {ExecutionReadResult} from '@/lib/cases/execution-overlay.mjs';

type Directory={schema:'zenith.hub-cases-directory.v1';workspaceId:string;defaultSourceKey:string|null;sources:{sourceKey:string;label:string;kind:CasesSource['kind'];store:{storeId:string;datasetEpoch:string};state:string}[]};
type ScopeRead={schema:'zenith.hub-cases-scope.v1';scope:CasesScope;admittedUntil:number};
type OwnerCase={id:string;service_request_id:string;obligation:string;state:CaseRow['state'];version:number;created_at:string;updated_at:string;current_plan_revision_id:string|null;plan_scope?:string|null};
type Observation={schema:'zenith.hub-cases-observation.v1';scope:CasesScope;operation:string;result:{observed_at:string;data:Record<string,unknown>}};
const snapshots=createCaseViewCache({validateSnapshot:(v,s)=>isCasesModel(v)&&v.scope!==null&&caseViewScope(v.scope)===caseViewScope(s)});
const empty=(sources:CasesSource[]):CasesModel=>({sources,scope:null,page:null,detail:null});
const sourcesFor=(d:Directory):CasesSource[]=>d.sources.map(s=>({key:s.sourceKey,label:s.label,kind:s.kind,storeId:s.store.storeId,datasetEpoch:s.store.datasetEpoch,state:s.state==='needs-access'?'needs-access':'checking'}));
const row=(c:OwnerCase):CaseRow=>({id:c.id,serviceRequestId:c.service_request_id,obligation:c.obligation,state:c.state,version:c.version,createdAt:c.created_at,updatedAt:c.updated_at,currentPlanRevisionId:c.current_plan_revision_id});
class ReadFailure extends Error{constructor(public code:string){super(code);}}
async function read<T>(params:Record<string,string>,signal:AbortSignal):Promise<T>{
 const response=await fetch('/api/cases?'+new URLSearchParams(params),{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
 const value=await response.json();if(!response.ok)throw new ReadFailure(typeof value?.error==='string'?value.error:'case_read_unavailable');return value;
}
const directoryValid=(v:Directory)=>v?.schema==='zenith.hub-cases-directory.v1'&&typeof v.workspaceId==='string'&&Array.isArray(v.sources)&&isCasesModel(empty(sourcesFor(v)));
function sourceState(error:unknown):CasesSource['state']{
 const code=error instanceof ReadFailure?error.code:'';
 if(code==='case_read_access_required')return 'needs-access';
 if(code==='case_read_forbidden'||code==='case_read_wrong_origin')return 'forbidden';
 if(['case_source_identity_mismatch','case_read_scope_changed'].includes(code))return 'identity-mismatch';
 if(['case_read_unsupported','case_read_invalid_result','case_source_migration_required'].includes(code))return 'unsupported';
 return 'unavailable';
}
const textFor=(state:CasesSource['state'])=>state==='needs-access'?'Reader access has not been enabled for this service.':state==='forbidden'?'Reader access is no longer available.':state==='identity-mismatch'?'The service no longer matches its admitted identity. Reconcile it before reading.':state==='unsupported'?'This service needs a compatible Cases reader and identity setup.':'Cases could not be checked. Try refreshing.';
const graphRef=(r:RetainedServiceRef)=>({storeId:r.store_id,datasetEpoch:r.dataset_epoch,objectId:r.object_id,objectRevision:r.object_revision,sha256:r.sha256,schema:{id:r.schema_id,sha256:r.schema_sha256},definitionSetDigest:r.definition_set_digest,definitions:[{id:r.context_id,sha256:r.context_sha256},{id:r.profile_id,sha256:r.profile_sha256}]});
const mappingId=(r:RetainedServiceRef)=>btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(r)))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const caseHref=(source:string,id:string)=>'/hub/cases/'+encodeURIComponent(source)+'/'+encodeURIComponent(id);

export function CasesPage({sourceKey='',caseId='',proposalRef=''}:{sourceKey?:string;caseId?:string;proposalRef?:string}){
 const router=useRouter(),[directory,setDirectory]=useState<Directory|null>(null),[model,setModel]=useState<CasesModel|null>(null),[view,setView]=useState<CasesView>(()=>({...defaultCasesView(),sourceKey,selectedCaseId:caseId,...(proposalRef?{section:'plan' as const}:{})}));
 const [refresh,setRefresh]=useState(0),[cursor,setCursor]=useState<string|null>(null),[listBusy,setListBusy]=useState(false),[detailBusy,setDetailBusy]=useState(false),[error,setError]=useState(''),[admittedUntil,setAdmittedUntil]=useState(0);
 const [activityCursor,setActivityCursor]=useState<string|null>(null),[graph,setGraph]=useState<ExecutionReadResult|null>(null),[graphView,setGraphView]=useState(defaultCaseGraphView),[graphBusy,setGraphBusy]=useState(false),[nodeContent,setNodeContent]=useState<CaseGraphNodeContent|null>(null);
 const [retainedProposal,setRetainedProposal]=useState<{ref:string;model:InitialReleaseView}|null>(null),[proposalFailed,setProposalFailed]=useState(false);
 const graphBinding=useRef('');
 const workspace=useRef(''),latest=useRef(model);latest.current=model;
 const scopeKey=model?.scope?caseViewScope(model.scope):'';
 const currentPlanId=model?.detail?.case.currentPlanRevisionId??null;
 const graphRevision=graph?.retained?.planRef.sha256||'';
 const contentBinding=model?.detail?.case.id===view.selectedCaseId?admitCasePlanContentBinding(graph,model.scope,view.selectedCaseId,currentPlanId):null;
 const planContent=useCasePlanContent({binding:contentBinding,enabled:['plan','progress'].includes(view.section)&&graphView.mode==='handling'&&admittedUntil>Date.now(),read});
 useEffect(()=>{setActivityCursor(null);setGraph(null);setNodeContent(null);setGraphView(defaultCaseGraphView());graphBinding.current='';},[scopeKey,view.sourceKey,view.selectedCaseId,currentPlanId]);
 function status(key:string,state:CasesSource['state'],retain=false){
  setModel(prior=>prior?{...(retain?prior:empty(prior.sources)),sources:prior.sources.map(s=>s.key===key?{...s,state,message:textFor(state)}:s)}:prior);
 }
 useEffect(()=>visiblePoll(()=>setRefresh(v=>v+1),{interval:30000}),[]);
 useEffect(()=>{if(sourceKey)setView(prior=>prior.sourceKey===sourceKey&&prior.selectedCaseId===caseId&&!proposalRef?prior:{...prior,sourceKey,selectedCaseId:caseId,section:proposalRef?'plan':'overview'});},[sourceKey,caseId,proposalRef]);
 useEffect(()=>{
  setProposalFailed(false);
  if(!proposalRef||!sourceKey||!caseId||!scopeKey||view.sourceKey!==sourceKey||view.selectedCaseId!==caseId||view.section!=='plan'){setRetainedProposal(null);return;}
  const life=new AbortController();
  void read<InitialReleaseView>({source:sourceKey,id:caseId,operation:'proposal',proposal:proposalRef},life.signal).then(value=>{
   if(life.signal.aborted)return;
   if(caseViewScope(value.scope)!==scopeKey||value.caseId!==caseId||!['inspect-only','reviewable','outcome-unknown'].includes(value.action.state))throw new ReadFailure('case_read_invalid_result');
   setRetainedProposal({ref:proposalRef,model:value});
  }).catch(()=>{if(!life.signal.aborted){setRetainedProposal(null);setProposalFailed(true);}});
  return()=>life.abort();
 },[sourceKey,caseId,proposalRef,scopeKey,view.sourceKey,view.selectedCaseId,view.section,refresh]);
 useEffect(()=>{
  const life=new AbortController();
  void read<Directory>({},life.signal).then(d=>{
   if(life.signal.aborted)return;
   if(!directoryValid(d))throw new ReadFailure('case_read_invalid_result');
   if(workspace.current!==d.workspaceId){
    snapshots.clear();workspace.current=d.workspaceId;
    const saved=readCasesView(window.sessionStorage,d.workspaceId);
    const restored=restoreCasesView(saved,{sourceKey,caseId,defaultSourceKey:d.defaultSourceKey||''});
    setView(proposalRef?{...restored,section:'plan'}:restored);
    setModel(empty(sourcesFor(d)));setCursor(null);
   }
   setDirectory(d);setError('');
  }).catch(e=>{if(!life.signal.aborted){setError('Case sources could not be checked. Refresh to try again.');if(sourceState(e)!=='unavailable'){snapshots.clear();setModel(null);}}});
  return()=>life.abort();
 },[refresh,sourceKey,caseId,proposalRef]);
 useEffect(()=>{if(directory)saveCasesView(window.sessionStorage,directory.workspaceId,view);},[directory,view]);
 useEffect(()=>{
  if(!directory)return;
  const life=new AbortController(),source=directory.sources.find(s=>s.sourceKey===view.sourceKey);
  if(!source){snapshots.clear();setModel(empty(sourcesFor(directory)));setAdmittedUntil(0);setListBusy(false);return;}
  const key='list:'+view.stateFilter+':'+(cursor||'');setListBusy(true);setError('');
  let admittedDeadline=admittedUntil;
  void (async()=>{
   const access=await read<ScopeRead>({source:view.sourceKey,operation:'scope'},life.signal);
   if(life.signal.aborted)return;
   if(access.schema!=='zenith.hub-cases-scope.v1'||access.scope.workspaceId!==directory.workspaceId||access.scope.sourceKey!==source.sourceKey||access.scope.storeId!==source.store.storeId||access.scope.datasetEpoch!==source.store.datasetEpoch||!Number.isFinite(access.admittedUntil)||access.admittedUntil<=Date.now())throw new ReadFailure('case_source_identity_mismatch');
   caseViewScope(access.scope);
   if(!latest.current?.scope||caseViewScope(latest.current.scope)!==caseViewScope(access.scope))setModel({...empty(sourcesFor(directory)),scope:access.scope});
   snapshots.activate(access.scope);admittedDeadline=access.admittedUntil;setAdmittedUntil(access.admittedUntil);
   const cached=snapshots.peek(access.scope,key);if(cached&&isCasesModel(cached.value))setModel({...cached.value,sources:sourcesFor(directory).map(s=>s.key===source.sourceKey?{...s,state:'stale'}:s)});
   const ticket=snapshots.begin(access.scope,key),value=await read<Observation>({source:view.sourceKey,operation:'list',limit:'25',...(cursor?{cursor}:{}),...(view.stateFilter!=='all'?{state:view.stateFilter}:{})},life.signal);
   if(life.signal.aborted)return;
   if(value.schema!=='zenith.hub-cases-observation.v1'||value.operation!=='case.list'||caseViewScope(value.scope)!==caseViewScope(access.scope))throw new ReadFailure('case_read_scope_changed');
   const d=value.result.data,next:CasesModel={sources:sourcesFor(directory).map(s=>s.key===source.sourceKey?{...s,state:'fresh',observedAt:value.result.observed_at}:s),scope:value.scope,page:{rows:(d.rows as OwnerCase[]).map(row),nextCursor:d.next_cursor as string|null,visibilityRevision:d.visibility_revision as string,coverage:'authorized_scope',observedAt:value.result.observed_at},detail:null};
   const prior=latest.current,retained=prior?.detail,observed=retained&&next.page?.rows.find(r=>r.id===retained.case.id);
   // A list refresh must not collapse unchanged inspection. Retention requires
   // the same admitted scope and every newly observed owner row field to agree.
   if(prior?.scope&&caseViewScope(prior.scope)===caseViewScope(value.scope)&&retained&&observed&&Object.keys(observed).every(k=>observed[k as keyof CaseRow]===retained.case[k as keyof CaseRow]))next.detail=retained;
   if(!isCasesModel(next))throw new ReadFailure('case_read_invalid_result');
   if(snapshots.commit(ticket,next))setModel(next);
  })().catch(e=>{
   if(life.signal.aborted)return;
   if(e instanceof ReadFailure&&e.code==='cursor_stale'){setError('This page changed. Refresh to read its current Cases.');return;}
   const state=sourceState(e),retain=state==='unavailable'&&admittedDeadline>Date.now()&&latest.current?.scope?.sourceKey===source.sourceKey;
   if(retain){snapshots.failed('network');status(source.sourceKey,'stale',true);setError(textFor(state));}
   else{snapshots.clear();setAdmittedUntil(0);status(source.sourceKey,state);}
  }).finally(()=>{if(!life.signal.aborted)setListBusy(false);});
  return()=>life.abort();
 // Current source/epoch comes from the directory; Case selection does not reload the list.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[directory,view.sourceKey,view.stateFilter,cursor]);
 useEffect(()=>{
  const current=latest.current,scope=current?.scope;if(!scope||!view.selectedCaseId){setDetailBusy(false);return;}
  const life=new AbortController(),selected=view.selectedCaseId,source=view.sourceKey;
  if(scope.sourceKey!==source){setDetailBusy(false);return;}setDetailBusy(true);
  void (async()=>{
   const value=await read<Observation>({source,operation:'inspect',id:selected},life.signal);
   if(life.signal.aborted)return;
   if(value.schema!=='zenith.hub-cases-observation.v1'||value.operation!=='case.inspect'||caseViewScope(value.scope)!==caseViewScope(scope))throw new ReadFailure('case_read_scope_changed');
   const d=value.result.data,c=d.case as OwnerCase,detail:CaseDetail={case:row(c),plan:c.plan_scope===null&&!c.current_plan_revision_id?{state:'none'}:{state:'legacy',...(c.plan_scope?{scopeText:c.plan_scope}:{}),...(c.current_plan_revision_id?{revisionId:c.current_plan_revision_id}:{})}};
   setModel(prior=>{if(!prior?.scope||caseViewScope(prior.scope)!==caseViewScope(scope))return prior;const next={...prior,detail};return isCasesModel(next)?next:prior;});
   const optional=await Promise.allSettled([
    (d.redaction as {source_details_omitted:boolean}).source_details_omitted?Promise.resolve(null):read<Observation>({source,operation:'request',id:c.service_request_id},life.signal),
    read<Observation>({source,operation:'activity',id:selected,limit:'25',...(activityCursor?{cursor:activityCursor}:{})},life.signal)
   ]);
   if(life.signal.aborted)return;
   for(const item of optional)if(item.status==='fulfilled'&&item.value&&caseViewScope(item.value.scope)!==caseViewScope(scope))throw new ReadFailure('case_read_scope_changed');
   if(optional.some(item=>item.status==='rejected'&&sourceState(item.reason)==='forbidden')){
    const check=await read<ScopeRead>({source,operation:'scope'},life.signal);if(caseViewScope(check.scope)!==caseViewScope(scope))throw new ReadFailure('case_read_scope_changed');
   }
   const request=optional[0];if(request.status==='fulfilled'&&request.value){const r=request.value.result.data.request as {id:string;summary:string;details:string};detail.source={id:r.id,summary:r.summary,details:r.details};}
   const activity=optional[1];if(activity.status==='fulfilled'&&activity.value){const a=activity.value.result.data as {events:{event_id:string;occurred_at:string;operation:string}[];next_sequence:number;complete:boolean};detail.activity={state:'available',entries:a.events.map(e=>({id:e.event_id,at:e.occurred_at,operation:e.operation})),nextCursor:a.complete?null:String(a.next_sequence)};}else detail.activity={state:activity.status==='rejected'&&sourceState(activity.reason)==='forbidden'?'forbidden':'unavailable',entries:[]};
   setModel(prior=>{if(!prior?.scope||caseViewScope(prior.scope)!==caseViewScope(scope))return prior;const next={...prior,detail};return isCasesModel(next)?next:{...prior,detail:null};});
  })().catch(e=>{if(!life.signal.aborted){const state=sourceState(e);if(state!=='unavailable'){snapshots.clear();setAdmittedUntil(0);status(source,state);}else setError('Case details could not be checked. Refresh to try again.');}}).finally(()=>{if(!life.signal.aborted)setDetailBusy(false);});
  return()=>life.abort();
 },[scopeKey,view.sourceKey,view.selectedCaseId,model?.page?.observedAt,activityCursor]);
 useEffect(()=>{
  const scope=model?.scope,detail=model?.detail;
  if(!scope||detail?.case.id!==view.selectedCaseId||!['plan','progress'].includes(view.section)){setGraphBusy(false);return;}
  const life=new AbortController(),selected=view.selectedCaseId,plan=detail.case.currentPlanRevisionId,bound=JSON.stringify([caseViewScope(scope),selected,plan]);
  if(graphBinding.current!==bound){graphBinding.current=bound;setGraph(null);setNodeContent(null);setGraphView(readCaseGraphView(window.sessionStorage,scope,selected,plan));return;}
  setGraphBusy(true);
  void read<ExecutionReadResult>({source:scope.sourceKey,operation:'graph',id:selected,...(plan?{plan}:{}),...(graphView.cursor?{cursor:graphView.cursor}:{}),...(graphView.map?{map:graphView.map}:{}),...(graphView.mapCursor?{mapCursor:graphView.mapCursor}:{}),...(graphView.executionCursor?{executionCursor:graphView.executionCursor}:{})},life.signal).then(value=>{
   if(life.signal.aborted)return;
   if(value.schema!=='zenith.hub-case-graph.v1'||!isCaseGraphModel(value.model)||caseViewScope(value.model.scope)!==caseViewScope(scope)||value.model.caseId!==selected||value.model.casePlanId!==plan)throw new ReadFailure('case_read_invalid_result');
   setGraph(value);
   if(!graphView.map&&value.mapSelection?.selectedMapRef)setGraphView(prior=>({...prior,map:mappingId(value.mapSelection.selectedMapRef!)}));
  }).catch(async e=>{
   if(life.signal.aborted)return;setGraph(null);setNodeContent(null);
   if(e instanceof ReadFailure&&e.code==='cursor_stale'){setGraphView(prior=>({...prior,cursor:null,executionCursor:null,mapCursor:null,nodePage:0}));setError('The retained graph changed. Its first page will be read again.');return;}
   if(sourceState(e)==='forbidden'){
    try{const current=await read<ScopeRead>({source:scope.sourceKey,operation:'scope'},life.signal);if(caseViewScope(current.scope)!==caseViewScope(scope)){snapshots.clear();setAdmittedUntil(0);status(scope.sourceKey,'forbidden');}}catch{if(!life.signal.aborted){snapshots.clear();setAdmittedUntil(0);status(scope.sourceKey,'forbidden');}}
   }
   if(!life.signal.aborted)setError('Plan inspection is unavailable to this reader. The permitted Case view is retained.');
  }).finally(()=>{if(!life.signal.aborted)setGraphBusy(false);});
  return()=>life.abort();
 },[scopeKey,view.selectedCaseId,currentPlanId,view.section,graphView.cursor,graphView.executionCursor,graphView.mapCursor,graphView.map,refresh,graphBinding.current]);
 useEffect(()=>{
  const scope=graph?.model.scope;if(!scope||graph.model.caseId!==view.selectedCaseId||graph.model.casePlanId!==currentPlanId)return;
  saveCaseGraphView(window.sessionStorage,scope,view.selectedCaseId,currentPlanId,graphView);
 },[graph,graphView,view.selectedCaseId,currentPlanId]);
 useEffect(()=>{
  setNodeContent(null);const scope=graph?.model.scope,plan=graph?.model.casePlanId,node=graphView.selectedNodeId;
  if(graphView.mode!=='handling'||!scope||!plan||!node||graph.model.caseId!==view.selectedCaseId||plan!==currentPlanId||!graph.model.handling.graph?.nodes.some(n=>n.id===node))return;
  const life=new AbortController();
  void read<CaseNodeReadResult>({source:scope.sourceKey,operation:'node',id:view.selectedCaseId,plan,node},life.signal).then(value=>{
   if(life.signal.aborted)return;
   if(value.schema!=='zenith.hub-case-node.v1'||caseViewScope(value.scope)!==caseViewScope(scope)||value.caseId!==view.selectedCaseId||value.casePlanId!==plan||value.node.id!==node)throw new ReadFailure('case_read_invalid_result');
   const full:CaseGraphNodeContent={scope:value.scope,caseId:value.caseId,casePlanId:value.casePlanId,nodeId:node,instructions:value.node.instructions,evidenceRequirements:value.node.evidence_requirements,contentReferences:value.node.content_refs.map(graphRef),reviewRequirements:value.reviewRequirements.map(r=>({id:r.requirement_id,description:r.description,reviewerEntities:r.reviewer_entities,evidenceSchema:r.evidence_schema,maxAgeSeconds:r.max_age_seconds,nodeIds:r.node_ids,...(r.role_source_ref?{sourceReference:graphRef(r.role_source_ref)}:{})}))};
   if(!isCaseGraphNodeContent(full))throw new ReadFailure('case_read_invalid_result');setNodeContent(full);
  }).catch(()=>{if(!life.signal.aborted)setNodeContent(null);});return()=>life.abort();
 // Immutable node content need not be fetched again for each status poll.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[scopeKey,graphRevision,graphView.mode,graphView.selectedNodeId,view.selectedCaseId,currentPlanId]);
 useEffect(()=>{
  if(!admittedUntil)return;const timer=setTimeout(()=>{snapshots.clear();setModel(prior=>prior?empty(prior.sources.map(s=>s.key===view.sourceKey?{...s,state:'checking'}:s)):null);setAdmittedUntil(0);},Math.max(0,admittedUntil-Date.now()));return()=>clearTimeout(timer);
 },[admittedUntil,view.sourceKey]);
 function change(next:CasesView){
  if(next.sourceKey!==view.sourceKey){snapshots.clear();setAdmittedUntil(0);setModel(prior=>prior?empty(prior.sources):null);setCursor(null);}
  if(next.stateFilter!==view.stateFilter)setCursor(null);
  setView(next);
 }
 const maps=graph?.mapSelection?[...graph.mapSelection.mapRefs,...(graph.mapSelection.selectedMapRef?[graph.mapSelection.selectedMapRef]:[])].filter((r,i,a)=>a.findIndex(v=>mappingId(v)===mappingId(r))===i):[];
 return <CasesWorkbench model={model} view={view} busy={listBusy||detailBusy} error={error} onViewChange={change} onRefresh={()=>{setCursor(null);setRefresh(v=>v+1);}} onLoadMore={()=>setCursor(model?.page?.nextCursor||null)} onLoadMoreActivity={()=>setActivityCursor(model?.detail?.activity?.nextCursor||null)} renderPlanProposals={({detail,scope})=><>
    <CasePlanningPanel key={JSON.stringify([caseViewScope(scope),detail.case.id,detail.case.version])}
      scope={scope} caseId={detail.case.id} caseVersion={detail.case.version} onRecorded={()=>setRefresh(value=>value+1)}
      recoveryOnly={detail.case.state!=='open'||Boolean(detail.case.currentPlanRevisionId)}
      proposalHref={ref=>caseHref(scope.sourceKey,detail.case.id)+'?proposal='+mappingId(ref)}/>
    <GeneratedProposalsPanel key={JSON.stringify([caseViewScope(scope),detail.case.id])} scope={scope} caseId={detail.case.id} refresh={refresh} read={read}
      proposalHref={ref=>caseHref(scope.sourceKey,detail.case.id)+'?proposal='+mappingId(ref)} toReference={graphRef} selectedSha256={retainedProposal?.model.proposal.reference.sha256}/>
    {detail.case.currentPlanRevisionId&&<CaseReplacementStatus scope={scope} caseId={detail.case.id} refresh={refresh}
      read={read} onRefresh={()=>setRefresh(value=>value+1)}/>}
  </>} renderSection={({detail,section,scope})=>section==='plan'&&proposalRef&&scope.sourceKey===sourceKey&&detail.case.id===caseId
  ? retainedProposal?.ref===proposalRef&&caseViewScope(retainedProposal.model.scope)===caseViewScope(scope)
   ? <InitialReleasePanel key={JSON.stringify([caseViewScope(scope),caseId,proposalRef])} model={retainedProposal.model} scope={scope}
       caseId={caseId} encodedRef={proposalRef} onRefresh={()=>setRefresh(value=>value+1)}/>
   : <p role={proposalFailed?'alert':'status'}>{proposalFailed?'The retained proposal is unavailable for this Case.':'Reading retained proposal…'}</p>
  : ['plan','progress'].includes(section)&&graph&&caseViewScope(graph.model.scope)===caseViewScope(scope)&&graph.model.caseId===detail.case.id&&graph.model.casePlanId===detail.case.currentPlanRevisionId?<CaseGraphInspector model={graph.model} expectedScope={scope} caseId={detail.case.id} casePlanId={detail.case.currentPlanRevisionId} busy={graphBusy} nodeContent={nodeContent} contentPanel={contentBinding?<CasePlanContent model={planContent.model} expectedScope={scope} caseId={detail.case.id} casePlanId={detail.case.currentPlanRevisionId} onRead={planContent.onRead} onReadNextChunk={planContent.onReadNextChunk}/>:undefined} liveStatus={graph.runtimeObservation?[graph.runtimeObservation.message,graph.runtimeObservation.run?.message].filter(Boolean).join(' '):undefined} mappingOptions={maps.length?maps.map(r=>({id:mappingId(r),label:r.canonical_id+' · revision '+r.object_revision})):undefined} selectedMappingId={graph.mapSelection?.selectedMapRef?mappingId(graph.mapSelection.selectedMapRef):graphView.map||''} onMappingChange={map=>setGraphView(prior=>({...prior,map:map||null,cursor:null,executionCursor:null,selectedNodeId:'',nodePage:0}))} mappingNextCursor={graph.mapSelection?.coverage?.nextCursor} onLoadMoreMappings={mapCursor=>setGraphView(prior=>({...prior,mapCursor}))} mode={graphView.mode} selectedNodeId={graphView.selectedNodeId} nodePage={graphView.nodePage} onModeChange={mode=>setGraphView(prior=>({...prior,mode,selectedNodeId:'',nodePage:0}))} onSelectNode={selectedNodeId=>setGraphView(prior=>({...prior,selectedNodeId}))} onNodePageChange={nodePage=>setGraphView(prior=>({...prior,nodePage}))} onLoadMore={(mode,next)=>setGraphView(prior=>({...prior,...(mode==='handling'?{cursor:next}:{executionCursor:next}),nodePage:0,selectedNodeId:''}))}/>:undefined} onOpenCase={(source,id)=>router.push(caseHref(source,id))} onNavigate={href=>router.push(href)}/>;
}
