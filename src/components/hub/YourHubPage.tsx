"use client";
import {visiblePoll} from "@/lib/hub/visible-poll.mjs";
import {configurationOverview,configurationTaskSummary,configurationViewIntent,configurationViewHref} from "@/lib/hub/configuration-view.mjs";
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {HubSettings,ResourceCanvas,ResourceDetail,ResourceFlow,type HubResource,type SetupDependencyGraph,type ConfigurationTask} from '@/vendor/zenith-ui/YourHub/YourHub';
import {MatrixSetupPanel} from "./MatrixSetupPanel";
import {hubStatusReader} from "@/lib/hub/status-reader.mjs";
import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import {settingsIntent,hermesConfigurationHref} from "@/lib/hub/main-view.mjs";
type Resource=HubResource&{source:'setup'|'connections';instanceId:string;configured?:boolean;installed?:boolean;running?:boolean;dataPath?:string;config:Record<string,string|number>;observation?:Record<string,unknown>};
type CatalogItem={id:string;label:string;description:string;modes:string[];defaultPort:number|null;serviceRequirements:string[];packageDependencies?:string[];source:{repository?:string;commit?:string;version?:string}};
type Operation={id:string;action:string;state:string;phase?:string;outcomeUnknown?:boolean;error?:string;progress?:{phase?:string;completed?:number;total?:number}[]};
type Snapshot={schema:'zenith.hub-overview.v1';csrf:string;revision:string;setupRevision:number|null;resources:Resource[];installedSoftware?:import('@/vendor/zenith-ui/YourHub/YourHub').HubInstalledSoftware[];catalog:CatalogItem[];dependencies?:SetupDependencyGraph;busy:boolean;operations:Operation[];warnings:{source:string;message:string}[]};
type Plan={id:string;action:string;expiresAt:number;items:{instanceId:string;componentId?:string;label:string;mode:string;source?:CatalogItem['source'];endpoint?:string;destination?:string;dataPath?:string;prerequisites:string[];effects:string[];downloadBytes?:number;requiredMiB?:number;preparationRequired?:boolean;serviceRequirements?:{componentId:string;satisfied:boolean;purpose:string}[];startBehavior?:string}[]};
type Candidate={componentId:string;endpoint:string;ownership:string;observation?:{reachable?:boolean}};
const messages:Record<string,string>={
 ENOSPC:'There is not enough free disk space to save this review. Free space, then review again; existing setup and data are retained.',
 connection_already_registered:'That service is already registered. Close Add and select the existing instance.',
 resource_already_registered:'That instance name is already used. Choose another name in Connection details.',
 setup_revision_changed:'Setup changed while this review was open. Review the current configuration again.',
 setup_plan_changed:'Setup changed while this review was open. Review again before applying.',
 setup_plan_expired:'This review expired. Review the current configuration again.',
 hub_plan_expired:'This review expired or the server restarted. Review again before applying.',
 setup_busy:'Another setup action is running. Its progress is retained below.',
 setup_outcome_unknown_reconcile:'A retained setup operation needs reconciliation before another change.',
 cross_site_action:'The page session changed. Refresh the Hub and review the action again.',
 existing_process_reuse_required:'Existing Process software was found. Use Local requests to review reuse instead of installing another copy.',
 existing_process_inspection_unknown:'The existing Process installation needs inspection before another copy can be installed.',
 unmet_prerequisites:'Resolve the prerequisites listed in the review before applying.',
 port_in_use:'That port is already in use. Choose another under Connection details.',
 invalid_component_configuration:'Check the name, address and connection details before reviewing.',
 private_remote_endpoint:'This private server needs an owner-configured connection policy before the Hub can contact it.',
};
const friendly=(e:unknown)=>{const code=e instanceof Error?e.message:String(e);return messages[code]||code.replaceAll('_',' ');};
const when=(value?:string|null)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():'Not checked';
const actionNames:Record<string,string>={start:'Start',stop:'Stop','upgrade-runtime':'Review Runtime upgrade','rollback-runtime':'Review Runtime rollback',configure:'Configure', 'resume-install':'Resume installation',disconnect:'Disconnect',reconnect:'Reconnect'};
export function HubSettingsPage() {
 const router=useRouter(),searchParams=useSearchParams(),appliedIntent=useRef<string|null>(null);
 const onNavigate=useCallback((href:string)=>router.push(href),[router]);
 const [task,setTask]=useState<ConfigurationTask>(()=>configurationViewIntent(searchParams.toString()).task);
 const [snapshot,setSnapshot]=useState<Snapshot|null>(()=>hubStatusReader.peek('/api/hub')),[error,setError]=useState(''),[fresh,setFresh]=useState(false),[working,setWorking]=useState(false),[refreshing,setRefreshing]=useState(false),[selected,setSelected]=useState<string|undefined>(()=>configurationViewIntent(searchParams.toString()).key);
 const [flow,setFlow]=useState<'choose'|'configure'|'connection'|'matrix'|null>(null),[componentId,setComponentId]=useState(''),[mode,setMode]=useState('connect'),[instanceId,setInstanceId]=useState(''),[label,setLabel]=useState(''),[endpoint,setEndpoint]=useState(''),[port,setPort]=useState(''),[secretRef,setSecretRef]=useState(''),[serverName,setServerName]=useState(''),[acknowledged,setAcknowledged]=useState(false);
 const [plan,setPlan]=useState<Plan|null>(null),[candidates,setCandidates]=useState<Candidate[]>([]),[notice,setNotice]=useState(''),[preparing,setPreparing]=useState<string|null>(null);
 const mutating=useRef(false);
 const latest=useRef(snapshot),sequence=useRef(0),statusRequest=useRef<AbortController|null>(null);latest.current=snapshot;
 const decode=async(response:Response)=>{const data=await response.json();if(!response.ok)throw Error(data.error||'hub_unavailable');return data;};
 const load=useCallback(async(force=false)=>{
  if(statusRequest.current)return;
  const abort=new AbortController(),ticket=++sequence.current;statusRequest.current=abort;setRefreshing(true);
  try{const data=await hubStatusReader.read('/api/hub',{signal:abort.signal,force}) as Snapshot;
   if(!abort.signal.aborted&&ticket===sequence.current){setSnapshot(data);setFresh(true);setError('');}
  }catch(e){if(!abort.signal.aborted&&ticket===sequence.current){setFresh(false);throw e;}}
  finally{if(statusRequest.current===abort){statusRequest.current=null;setRefreshing(false);}}
 },[]);
 useEffect(()=>{
  const refresh=()=>{if(!document.hidden)return load().catch(e=>setError(friendly(e)));};
  const stop=visiblePoll(refresh,{interval:30000});
  const unsubscribe=hubStatusReader.subscribe(({reason,urls}: {reason:string;urls:string[]})=>{if(!urls.includes('/api/hub'))return;setFresh(false);sequence.current++;statusRequest.current?.abort();statusRequest.current=null;if(reason==='session'){setSnapshot(null);setPlan(null);setFlow(null);}if(!mutating.current)refresh();});
  return()=>{stop();unsubscribe();statusRequest.current?.abort();statusRequest.current=null;sequence.current++;};
 },[load]);
 useEffect(()=>{if(!preparing||!snapshot)return;const operation=snapshot.operations.find(o=>o.id===preparing);if(operation?.state==='complete'){setPreparing(null);setNotice('Software preparation is complete. Review the installation to continue.');}else if(operation?.state==='reconciliation-required'){setPreparing(null);setError('Preparation was interrupted. Reconcile the retained setup operation before retrying.');}},[snapshot,preparing]);
 const send=async(body:Record<string,unknown>)=>{
  hubStatusReader.invalidate();
  try{return await decode(await fetch('/api/hub',{method:'POST',headers:{'content-type':'application/json','x-zenith-csrf':latest.current?.csrf||''},body:JSON.stringify({schema:'zenith.hub-action.v1',...body})}));}
  finally{hubStatusReader.invalidate();}
 };
 const perform=async(fn:()=>Promise<void>)=>{if(working)return;mutating.current=true;setWorking(true);setError('');try{await fn();}catch(e){setError(friendly(e));}finally{mutating.current=false;setWorking(false);void load().catch(e=>setError(friendly(e)));}};
 const accept=(data:Snapshot)=>{if(data.schema==='zenith.hub-overview.v1'){sequence.current++;setSnapshot(data);setFresh(true);}};
 const displaySnapshot=(error||!fresh)&&snapshot?{...snapshot,resources:snapshot.resources.map(r=>({...r,stale:true})),installedSoftware:snapshot.installedSoftware?.map(copy=>({...copy,stale:true})),softwareInspection:'unavailable'}:snapshot;
 const observedNow=Date.now(),configuration=configurationOverview(displaySnapshot,observedNow,task),taskSummary=configurationTaskSummary(displaySnapshot,task,observedNow);
 const selectedKey=selected||configuration[0]?.entries[0]?.key;
 const item=snapshot?.catalog.find(c=>c.id===componentId),resource=snapshot?.resources.find(r=>r.key===selectedKey);
 const unresolved=snapshot?.operations.some(o=>o.outcomeUnknown||o.state==='reconciliation-required'),blocked=!fresh||working||snapshot?.busy===true||unresolved===true||preparing!==null;
 function selectEntry(key:string){if(flow||plan||working)return;setSelected(key);router.replace(configurationViewHref(key,task),{scroll:false});}
 function selectTask(value:ConfigurationTask){if(flow||plan||working)return;setTask(value);router.replace(configurationViewHref(selectedKey,value),{scroll:false});}
 function choose(c:CatalogItem){if(plan)void send({operation:'cancel',planId:plan.id}).catch(()=>{});setPlan(null);setError('');setSelected(undefined);setComponentId(c.id);setMode(c.modes.includes('connect')?'connect':'install');setInstanceId(c.id+'-'+crypto.randomUUID().slice(0,6));setLabel(c.label);setEndpoint('');setPort(String(c.defaultPort||''));setSecretRef('');setServerName('');setAcknowledged(false);setCandidates([]);setFlow('configure');setNotice('');}
 useEffect(()=>{
  if(!snapshot)return;
  const search=searchParams.toString();
  if(appliedIntent.current===search)return;
  appliedIntent.current=search;
  const view=configurationViewIntent(search);setTask(view.task);
  if(view.key){setSelected(view.key);setFlow(null);return;}
  const intent=settingsIntent(search,snapshot);
  if(intent?.kind==="select"){setSelected(intent.resourceKey);setFlow(null);}
  else if(intent?.kind==="add"){const c=snapshot.catalog.find(c=>c.id===intent.componentId);if(c)choose(c);}
  else if(intent?.kind==="multiple")setNotice("Choose one of your "+intent.count+" configured "+intent.label+" instances below.");
  // A URL opens an existing panel or a blank form; it never reviews or applies configuration.
  // Apply an intent once so polling cannot reopen a panel the user closed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[searchParams,snapshot]);
 function config(){return mode==='connect'?{label,endpoint,...(secretRef?{secretRef}:{})}:{label,...(port?{port:Number(port)}:{}),...(componentId==='matrix'?{serverName,domainMode:'development',access:'private',federation:false,identityAcknowledged:acknowledged}:{})};}
 function inspectCheck(entryKey:string,checkId:string){
  if(flow||plan||working||!snapshot||entryKey!==selectedKey)return;
  const selectedEntry=configuration.flatMap(app=>app.entries).find(entry=>entry.key===entryKey);
  if(!selectedEntry)return;
  if(checkId==='software'||checkId==='health'){void load(true).catch(e=>setError(friendly(e)));return;}
  const current=snapshot.resources.find(item=>item.key===entryKey);
  if(!current)return;
  if(current.componentId==='hermes'){router.push(hermesConfigurationHref(current.instanceId));return;}
  if(current.componentId==='matrix'){setFlow('matrix');return;}
  if(checkId==='setup'&&current.mode==='connect'&&['process-runtime','service-management'].includes(current.componentId)){
   setComponentId(current.componentId);setInstanceId(current.instanceId);setLabel(current.label);setMode('connect');setEndpoint(current.endpoint||'');setFlow('connection');return;
  }
  router.push('/help#manual-setup');
 }
 async function reviewAdd(prepareArtifacts=false){if(!snapshot)return;await perform(async()=>{if(plan)await send({operation:'cancel',planId:plan.id});const out=await send(flow==='connection'&&resource?{operation:'plan-update-connection',resourceKey:resource.key,endpoint,expectedRevision:snapshot.setupRevision}:{operation:'plan-add',componentId,instanceId,mode,config:config(),expectedRevision:snapshot.setupRevision,...(prepareArtifacts?{prepareArtifacts:true}:{})});setPlan(out.plan);});}
 async function reviewControl(action:string){if(!resource)return;await perform(async()=>{const out=await send({operation:'plan-control',resourceKey:resource.key,action});setFlow(null);setPlan(out.plan);});}
 async function closeFlow(){await perform(async()=>{if(plan)await send({operation:'cancel',planId:plan.id});setPlan(null);setFlow(null);setError('');});}
 async function apply(){if(!plan)return;await perform(async()=>{const result=await send({operation:'apply',planId:plan.id});accept(result);if(plan.action==='prepare-artifacts'){setPreparing(result.operationId||null);setNotice(result.accepted?'Preparing software. You can close this panel; progress will be retained.':'Software preparation is complete. Review the installation to continue.');setFlow('configure');}else{if(flow&&flow!=='connection')setSelected('setup:'+instanceId);setFlow(null);setNotice(result.accepted?'Setup is running. You can keep using the Hub while it completes.':'Instance updated.');}setPlan(null);});}
 const modalTitle=plan?'Review '+({connect:'connection',install:'installation','prepare-artifacts':'software preparation'}[plan.action]||plan.action):flow==='connection'?'Update '+(item?.label||'service')+' connection':flow==='choose'?'What would you like to add?':mode==='connect'?'Connect '+(item?.label||'app'):'Set up '+(item?.label||'app');
 const active=snapshot?.operations.filter(o=>o.state!=='complete')||[];
 const notices=<><p><Link href="/settings/response-schemas">Service response schemas</Link></p><details><summary>Development tools</summary><p><Link href="/settings/process-example">Local process demo</Link> — uses separate example data; it does not configure live execution.</p></details>{error&&!flow&&!plan&&<div className="zn-your-hub__notice is-error" role="alert">{error}</div>}{notice&&!flow&&!plan&&<div className="zn-your-hub__notice" role="status">{notice}</div>}{snapshot?.warnings.map(w=><div className="zn-your-hub__notice is-error" key={w.source}>{w.message}</div>)}{active.length>0&&<div className="zn-your-hub__notice"><strong>{unresolved?'Setup needs attention':'Setup in progress'}</strong>{active.map(o=><p key={o.id}>{o.action.replaceAll('-',' ')} · {o.phase||o.state}{o.error?' · '+o.error:''}</p>)}{unresolved&&<button disabled={working} onClick={()=>void perform(async()=>{accept(await send({operation:'reconcile-setup'}));})}>Reconcile retained setup</button>}</div>}</>;
 if(!snapshot)return <ResourceCanvas paused><main id="hub-main" className="zn-configuration"><header className="zn-configuration__head"><h1>Configuration &amp; settings</h1><Link className="zn-your-hub__back" href="/hub/requests">Requests →</Link></header><div className="zn-your-hub__loading" role="status"><p>{error||'Reading Configuration & settings…'}</p>{error&&<button onClick={()=>void load().catch(e=>setError(friendly(e)))}>Try again</button>}</div></main></ResourceCanvas>;
 return <><HubSettings configuration={configuration} task={task} onTaskChange={selectTask} taskSummary={taskSummary} onCheckAction={inspectCheck} installedSoftware={snapshot.installedSoftware} intakeHref="/settings/requests" historyHref="/settings/history" onNavigate={onNavigate} dependencies={undefined} onConfigureDependency={id=>{const existing=snapshot.resources.find(r=>r.componentId===id);if(id==="hermes"){router.push(hermesConfigurationHref(existing?.instanceId));return;}if(existing)setSelected(existing.key);else{const c=snapshot.catalog.find(c=>c.id===id);if(c)choose(c);}}} resources={snapshot.resources} onSelect={selectEntry} onRefresh={()=>void load(true).catch(e=>setError(friendly(e)))} busy={blocked||snapshot.setupRevision===null} refreshing={refreshing} selectionLocked={working} selectedKey={selectedKey} notices={notices} catalog={snapshot.catalog} onChoose={id=>{const c=snapshot.catalog.find(c=>c.id===id);if(c&&!blocked)choose(c);}} flowContent={resource?.componentId==="matrix"&&flow==="matrix"&&!plan?<ResourceFlow title="Configure Matrix" eyebrow="MATRIX HOMESERVER AND ACCOUNT" onClose={()=>setFlow(null)}><MatrixSetupPanel instanceId={resource.instanceId} onControl={action=>void reviewControl(action)}/></ResourceFlow>:(flow||plan)&&<ResourceFlow title={modalTitle} eyebrow={plan?'REVIEW BEFORE APPLYING':flow==='connection'?'UPDATE EXISTING CONNECTION':'ADD APP OR SERVICE'} onClose={()=>void closeFlow()}>
  {error&&<p className="zn-resource-dialog__error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {plan?<><p>Check what will change. Existing instances and data remain in place.</p>{plan.items.map(i=><div className="zn-resource-dialog__review" key={i.instanceId}><h3>{i.label}</h3><ul>{i.effects.map((effect,n)=><li key={n}>{effect}</li>)}</ul>{i.endpoint&&<p>{i.endpoint}</p>}{i.downloadBytes? <p>Download: {(i.downloadBytes/1024**2).toFixed(1)} MiB</p>:null}{i.requiredMiB&&<p>Required free space: {i.requiredMiB} MiB</p>}{i.prerequisites.length>0&&<div role="status"><strong>Before continuing</strong><ul>{i.prerequisites.map((p,n)=><li key={n}>{p}</li>)}</ul></div>}{i.serviceRequirements?.some(r=>!r.satisfied)&&<p>Execution requires {i.serviceRequirements.filter(r=>!r.satisfied).map(r=>r.componentId).join(', ')}. Those services will not be installed or started by this action.</p>}<details><summary>Source and storage</summary><dl>{i.source?.repository&&<><dt>Source</dt><dd>{i.source.repository}<br/>{i.source.commit||i.source.version}</dd></>}{i.destination&&<><dt>Software</dt><dd>{i.destination}</dd></>}{i.dataPath&&<><dt>Data</dt><dd>{i.dataPath}</dd></>}{i.startBehavior&&<><dt>Startup</dt><dd>{i.startBehavior}</dd></>}</dl></details></div>)}
   <div className="zn-your-hub__actions"><button className="zn-your-hub__primary" disabled={working||plan.items.some(i=>i.prerequisites.length>0)} onClick={()=>void apply()}>{working?'Applying…':plan.action==='connect'?'Save connection':plan.action==='install'?'Install app':plan.action==='prepare-artifacts'?'Prepare software':'Apply change'}</button>{plan.action==='install'&&plan.items.some(i=>i.preparationRequired)&&<button disabled={working} onClick={()=>void reviewAdd(true)}>Review software preparation</button>}<button disabled={working} onClick={()=>void perform(async()=>{await send({operation:'cancel',planId:plan.id});setPlan(null);setError('');})}>{flow?'Back to configuration':'Cancel review'}</button>{error&&flow&&<button disabled={working} onClick={()=>void reviewAdd()}>Refresh review</button>}</div><small>This review expires after two minutes. No software is downloaded before Apply.</small>
  </>:flow==='choose'?<><p>Choose an app or service. You can connect an existing service or set one up where supported.</p><div className="zn-resource-dialog__choices">{snapshot.catalog.map(c=><button key={c.id} onClick={()=>choose(c)}><strong>{c.label}</strong><span>{c.description}</span></button>)}</div></>:<form onSubmit={(e:FormEvent)=>{e.preventDefault();void reviewAdd();}}>
   {flow!=='connection'&&item&&!snapshot.installedSoftware?.some(s=>s.componentId===item.id)&&item.modes.filter(m=>['connect','install'].includes(m)).length>1&&<fieldset><legend>How would you like to add it?</legend><div className="zn-resource-dialog__choices">{item.modes.filter(m=>['connect','install'].includes(m)).map(m=><button type="button" key={m} aria-pressed={mode===m} disabled={blocked} onClick={()=>{setMode(m);setError('');}}><strong>{m==='connect'?'Connect existing':'Set up on this Mac'}</strong><span>{m==='connect'?'Keep the service where it runs today.':'Review software and storage before installing.'}</span></button>)}</div></fieldset>}
   <label>Name<input required maxLength={80} value={label} disabled={blocked||flow==='connection'} onChange={e=>setLabel(e.target.value)}/></label>
   {mode==='connect'?<><label>Service address<input type="url" required placeholder="http://127.0.0.1:4220" value={endpoint} disabled={blocked} onChange={e=>setEndpoint(e.target.value)}/></label><small>Adding a connection does not start or adopt the service.</small><div className="zn-your-hub__actions"><button type="button" disabled={blocked} onClick={()=>void perform(async()=>{setCandidates((await send({operation:'discover'})).candidates);})}>Find local services</button></div>{candidates.filter(c=>c.componentId===componentId).map(c=><p key={c.endpoint}>{c.endpoint} · {c.ownership==='hub-managed'||c.ownership==='external-registered'?'Already connected':c.observation?.reachable?'Available':'Unavailable'} {c.ownership==='external-unadopted'&&c.observation?.reachable&&<button type="button" onClick={()=>setEndpoint(c.endpoint)}>Use address</button>}</p>)}</>:<><p>Installation, configuration and starting are separate reviewed steps.</p>{componentId==='matrix'&&<><label>Permanent server name<input required placeholder="matrix.example.org" value={serverName} disabled={blocked} onChange={e=>setServerName(e.target.value)}/></label><label><input type="checkbox" required checked={acknowledged} disabled={blocked} onChange={e=>setAcknowledged(e.target.checked)}/>I understand that Matrix identities use this permanent server name.</label><small>This first setup uses private access. Public access and federation can be configured separately.</small></>}</>}
   <details><summary>Connection details</summary><label>Instance identifier<input required pattern="[a-z][a-z0-9-]{0,47}" maxLength={48} value={instanceId} disabled={blocked} onChange={e=>setInstanceId(e.target.value)}/></label>{mode==='install'&&item?.defaultPort&&<label>Local port<input type="number" min={1024} max={65535} required value={port} disabled={blocked} onChange={e=>setPort(e.target.value)}/></label>}{mode==='connect'&&<label>Existing credential reference (optional)<input value={secretRef} pattern="[a-z][a-z0-9-]{0,63}" disabled={blocked} onChange={e=>setSecretRef(e.target.value)}/><small>Use an owner-configured credential reference when this service requires authentication. Credentials stay in the service’s private credential store.</small></label>}</details>
   <div className="zn-your-hub__actions"><button type="submit" className="zn-your-hub__primary" disabled={blocked}>{preparing?'Preparing software…':working?'Preparing review…':'Review '+(mode==='connect'?'connection':'installation')}</button><button type="button" disabled={blocked} onClick={()=>setFlow(flow==='connection'?null:'choose')}>Back</button></div>
  </form>}
 </ResourceFlow>}>
  {resource&&<ResourceDetail title="Instance controls"><details><summary>Instance details</summary><dl><dt>Status</dt><dd>{resource.status}</dd>{typeof resource.observation?.readinessReason==='string'&&<><dt>Execution readiness</dt><dd>{resource.observation.readinessReason}</dd></>}<dt>Management</dt><dd>{resource.managed?'Managed by this Hub':'Managed outside Hub'}</dd><dt>Last checked</dt><dd>{when(resource.observedAt)}</dd>{resource.endpoint&&<><dt>Address</dt><dd>{resource.endpoint}</dd></>}{resource.dataPath&&<><dt>Data</dt><dd>{resource.dataPath}</dd></>}</dl></details>
   <div className="zn-your-hub__actions">{resource.actions.filter(a=>!(resource.componentId==="frank"&&a!=="resume-install")&&!(resource.componentId==="matrix"&&a==="configure")).map(a=><button disabled={blocked||resource.stale} key={a} onClick={()=>void reviewControl(a)}>{actionNames[a]||a}</button>)}{resource.mode==='connect'&&['process-runtime','service-management'].includes(resource.componentId)&&<button disabled={blocked||resource.stale} onClick={()=>{setComponentId(resource.componentId);setInstanceId(resource.instanceId);setLabel(resource.label);setMode('connect');setEndpoint(resource.endpoint||'');setFlow('connection');}}>Edit connection</button>}{resource.mode==='connect'&&<button disabled={blocked||resource.stale} onClick={()=>void reviewControl(resource.enabled?'disconnect':'reconnect')}>{resource.enabled?'Disconnect':'Reconnect'}</button>}{resource.componentId==="matrix"&&<button disabled={working} onClick={()=>setFlow("matrix")}>Configure Matrix</button>}{resource.componentId==='hermes'&&<button onClick={()=>router.push(hermesConfigurationHref(resource.instanceId))}>Configure Hermes</button>}{resource.componentId!=="frank"&&<button disabled={blocked} onClick={()=>{const c=snapshot.catalog.find(c=>c.id===resource.componentId);if(c)choose(c);}}>Add another connection</button>}</div>
   {!resource.managed&&<p>Hub controls this connection. The service and its data stay with their current owner.</p>}
   <details><summary>Connection details</summary><dl>{Object.entries(resource.config).map(([k,v])=><div style={{display:'contents'}} key={k}><dt>{k.replaceAll(/([A-Z])/g,' $1')}</dt><dd>{String(v)}</dd></div>)}</dl></details>
  </ResourceDetail>}
 </HubSettings>

 </>;
}

/** Retained for older route consumers while /hub becomes the main workspace. */
export {HubSettingsPage as YourHubPage};
