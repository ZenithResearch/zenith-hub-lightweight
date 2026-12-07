/** Credential-free display only. No app grouping changes instance/copy identity or authority. */
const rows=v=>Array.isArray(v)?v:[];
const text=(v,fallback='')=>typeof v==='string'?v.slice(0,512):fallback;
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
function entry(r,now){
 const o=r.observation||{},at=stamp(r.observedAt),age=now-Date.parse(at),fresh=!r.stale&&!o.error&&at&&age>=-5000&&age<=30000,enabled=r.enabled!==false;
 const check=(label,value,detail='',tone='neutral')=>({label,value,detail,tone});
 const checks=[check(r.mode==='connect'?'Software ownership':'Local installation',r.mode==='connect'?'Existing external service':r.installed===true?'Installed':r.installed===false?'Installation incomplete':'Not verified',r.mode==='connect'?'Connecting does not install or adopt the service.':'Installation is separate from configuration and service checks.'),check('Saved setup',r.configured===false?'Needs configuration':'Connection retained',text(r.endpoint)||'Instance '+text(r.instanceId,r.key))];
 const health=!enabled?'Connection disabled':!fresh?'Needs a fresh check':o.reachable===true?'API reachable':o.reachable===false?'Unavailable':'Not verified';
 checks.push(check(r.componentId==='matrix'?'Homeserver connection':r.componentId==='frank'?'Dispatcher health':'API connection',r.componentId==='frank'?'No generic daemon check':health,at?'Last observed '+at:'No current observation',enabled&&fresh&&o.reachable===true&&r.componentId!=='frank'?'good':'neutral'));
 if(r.componentId==='hermes'){
  checks.push(check('Model provider',r.backendConfigured||r.config?.modelName?'Saved':'Not verified',[text(r.config?.providerId),text(r.config?.modelName)].filter(Boolean).join(' · ')||'Review the saved provider in Hermes configuration.'));
  checks.push(check('Last successful test reply',r.replyTest?.valid===true&&stamp(r.replyTest.observedAt)?r.replyTest.observedAt:'Not verified for this configuration','API capabilities alone do not prove inference. A saved reply test is historical evidence; use Hermes to check a new reply.',r.replyTest?.valid===true?'good':'neutral'));
 }else if(r.componentId==='matrix'){
  checks.push(check('Account & device',!enabled?'Disabled':!fresh?'Needs a fresh check':o.permission==='authenticated'?'Authenticated':o.permission==='session-expired'?'Session expired':'Not authenticated','Open Matrix configuration for the exact saved account/device identity and session controls.',enabled&&fresh&&o.permission==='authenticated'?'good':'neutral'));
  checks.push(check('Rooms & encryption','Check the selected room','Homeserver discovery and account authentication do not prove room decryption. Imported tokens do not import another device’s keys.'));
 }else if(r.componentId==='frank'){
  checks.push(check('Actor / provider registration','Not qualified by this Hub','Use the owning Runtime and Frank configuration. Generic Hub setup does not provision production actor/provider bindings or check a worker daemon.'));
 }else if(['process-runtime','service-management'].includes(r.componentId)){
  checks.push(check(r.componentId==='process-runtime'?'Runtime readiness':'Service readiness',!enabled?'Connection disabled':!fresh?'Needs a fresh check':o.applicationReady===true?(admitted(r,now)?'Ready':'Not qualified'):o.applicationReady===false?'Not ready':'Not checked',fresh?text(o.readinessReason,'No specific admission reason was reported.'):'A stale observation is not current readiness.',admitted(r,now)?'good':enabled&&fresh&&o.applicationReady===false?'warn':'neutral'));
  if(r.componentId==='service-management')checks.push(check('Request receiving','Managed per inbox','Room registration leaves receiving off. Review each room’s actual scoped receiver state under Request intake. A healthy Service connection does not enable receiving.'));
 }else if(r.componentId==='devgraph')checks.push(check('Read access',enabled&&fresh&&o.applicationReady===true?'Verified':'Not currently verified','Scoped write authorization is separate; this view does not change it.',enabled&&fresh&&o.applicationReady===true?'good':'neutral'));
 let openHref;try{const u=new URL(r.endpoint);if(r.componentId==='devgraph'&&enabled&&fresh&&o.applicationReady===true&&((u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port)||u.protocol==='https:')&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/')openHref=u.origin;}catch{}
 return {openHref,key:r.key,label:r.label,kind:'instance',identity:text(r.instanceId,r.key),software:r.mode==='connect'?'External':r.installed===true?'Installed':'Not verified',saved:r.configured===false?'Incomplete':'Saved',health:r.componentId==='frank'?'Dispatch not checked':health,checks};
}
export function configurationOverview(snapshot,now=Date.now(),task='receive-requests'){
 const order=['hermes','matrix','service-management','process-runtime','frank','devgraph'];
 task=task==='execute-work'?'execute-work':'receive-requests';
 return rows(snapshot?.catalog).slice().sort((a,b)=>(order.indexOf(a.id)<0?99:order.indexOf(a.id))-(order.indexOf(b.id)<0?99:order.indexOf(b.id))).map(c=>{
  const resources=rows(snapshot.resources).filter(r=>r.componentId===c.id),copies=rows(snapshot.installedSoftware).filter(r=>r.componentId===c.id);
  const entries=[...resources.map(r=>entry(r,now)),...copies.map(copy=>({key:copy.key,label:copy.label+' · '+copy.version,kind:'copy',identity:text(copy.copyId,copy.key),software:copy.stale?'Previously inspected':'Installed',saved:'No instance implied',health:'Not qualified',checks:[{label:'Inspected software copy',value:copy.stale?'Needs a fresh inspection':'Installation verified',detail:'Copy '+text(copy.copyId,copy.key)+' · version '+text(copy.version),tone:copy.stale?'neutral':'good'},{label:'Service / dispatch configuration',value:'Checked separately',detail:c.id==='frank'?'Frank has no generic daemon endpoint. Production actor/provider bindings must be configured through the owning Runtime and Frank.':'This copy is not automatically associated with a saved connection or active service.',tone:'neutral'}]}))];
  if(!entries.length)entries.push({key:'catalog:'+c.id,label:c.label,kind:'available',identity:c.id,software:'Not verified',saved:'No saved instance',health:'Not checked',checks:[{label:'Setup',value:'No saved instance',detail:'Inspect existing software and services before adding another copy. Unknown inspection does not establish absence.',tone:'neutral'}],addBlocked:['frank','process-runtime','service-management'].includes(c.id)&&snapshot.softwareInspection!=='complete'});
  return {id:c.id,label:c.label,description:c.description,entries:entries.map(e=>taskEntry(e,c.id,resources.find(r=>r.key===e.key),task,now))};
 });
}


const roles={hermes:'Agent',matrix:'Homeserver connection','service-management':'Request and Case service','process-runtime':'Workflow state & execution',frank:'Dispatcher & coordinator',devgraph:'External work graph'};
const checkIds={'Software ownership':'software','Local installation':'software','Saved setup':'setup','Homeserver connection':'health','Dispatcher health':'health','API connection':'health','Model provider':'model','Last successful test reply':'reply','Account & device':'account','Rooms & encryption':'rooms','Actor / provider registration':'worker','Runtime readiness':'admission','Service readiness':'admission','Request receiving':'receiving','Read access':'read','Inspected software copy':'software','Service / dispatch configuration':'setup','Setup':'setup'};
const current=(r,now)=>{
 const at=stamp(r?.observedAt),age=now-Date.parse(at);
 return Boolean(r&&r.enabled!==false&&!r.stale&&!r.observation?.error&&at&&age>=-5000&&age<=30000);
};
const admitted=(r,now)=>current(r,now)&&r.configured!==false&&r.running!==false&&r.observation?.reachable===true&&r.observation?.applicationReady===true&&!['credential-required','authentication_failed','access_denied','session-expired'].includes(r.observation?.permission);
function useLabel(id,r,kind,task,now){
 if(kind==='available')return 'Not set up';
 if(kind==='copy')return id==='frank'?'Dispatch not qualified':'Software only';
 if(task==='receive-requests'&&['process-runtime','frank'].includes(id)||task==='execute-work'&&id==='matrix')return 'Optional';
 if(id==='hermes')return r?.configured===false?'Configure model':r?.backendConfigured===true&&r?.replyTest?.valid===true&&stamp(r.replyTest.observedAt)?'Reply tested':'Reply not tested';
 if(id==='matrix')return current(r,now)&&r.observation?.permission==='authenticated'?'Account checked':'Check account';
 if(id==='service-management'&&task==='receive-requests')return 'Per inbox';
 if(id==='frank')return 'Dispatch not qualified';
 if(id==='devgraph')return admitted(r,now)?'Read verified':'Check read access';
 if(['process-runtime','service-management'].includes(id)){
  if(admitted(r,now))return id==='process-runtime'?'Runtime ready':'Service ready';
  return current(r,now)&&r.observation?.applicationReady===false?'Not ready':'Not qualified';
 }
 return 'Check separately';
}
function taskEntry(e,id,r,task,now){
 const use=useLabel(id,r,e.kind,task,now);
 const checks=e.checks.map(c=>{
  const key=Object.hasOwn(checkIds,c.label)?checkIds[c.label]:c.label;
  let badge=c.tone==='good'?'Checked':c.tone==='warn'?'Blocked':'Review';
  if(key==='software'&&e.kind==='instance')badge=e.software==='External'?'External':r?.stale?'Recheck':'Recorded';
  if(key==='setup'&&e.kind==='instance'&&e.saved==='Saved')badge='Saved';
  if(key==='model'&&c.value==='Saved')badge='Saved';
  if(key==='reply'&&c.tone==='good')badge='Historical';
  if(key==='rooms')badge='Per room';
  if(key==='receiving')badge='Per inbox';
  const action=key==='software'?{actionLabel:'Refresh status'}
   :key==='setup'&&e.kind==='instance'?id==='devgraph'||id==='frank'?{actionLabel:'Review setup requirements',actionHref:'/help#manual-setup'}:{actionLabel:'Review saved setup'}
   :key==='health'?id==='frank'?{actionLabel:'Review dispatcher requirements',actionHref:'/help#manual-execution'}:{actionLabel:'Recheck connection'}
   :['model','reply'].includes(key)?{actionLabel:'Configure model provider'}
   :key==='account'?{actionLabel:'Review Matrix account'}
   :key==='rooms'?{actionLabel:'Review Matrix rooms'}
   :key==='receiving'?{actionLabel:'Review room receivers',actionHref:'/settings/requests'}
   :['worker','admission'].includes(key)?{actionLabel:'Review execution requirements',actionHref:'/help#manual-execution'}
   :key==='read'?{actionLabel:'Review connection access'}:{};
  return {...c,id:key,badge,...action};
 });
 if(e.kind==='instance'){
  const optional=task==='receive-requests'&&['hermes','process-runtime','frank','devgraph'].includes(id)||task==='execute-work'&&['hermes','matrix','devgraph'].includes(id);
  const perInbox=task==='receive-requests'&&['matrix','service-management'].includes(id);
  checks.push({id:'task-use',label:'Ready for this task',
   value:perInbox?'Receiving is checked per inbox':optional?'Optional for this task':use,
   detail:perInbox?'A saved connection or authenticated account does not enable receiving. Review the exact room, encryption and scoped receiver under Request intake.':optional?'This app is optional here. Its separate setup, checks and permissions remain available.':'Installation and a live API do not prove worker registration or authority to execute. Admission remains with the owning services.',
   tone:!optional&&!perInbox&&current(r,now)&&r?.observation?.applicationReady===false?'warn':'neutral',
   badge:perInbox?'Per inbox':optional?'Optional':use==='Runtime ready'||use==='Service ready'?'Service checked':'Review',
   ...perInbox?{actionLabel:'Review receiving',actionHref:'/settings/requests'}:!optional?{actionLabel:'Review execution requirements',actionHref:'/help#manual-execution'}:{},
  });
 }
 return {...e,role:Object.hasOwn(roles,id)?roles[id]:'',health:e.health==='API reachable'?'Live':e.health,use,checks,inspectorChecks:e.kind==='instance'?groupedChecks(id,checks,task,use):undefined};
}
/** Purpose is a display preference, never service activation or an admission claim. */
export function configurationTaskSummary(snapshot,task='receive-requests',now=Date.now()){
 const resources=rows(snapshot?.resources);
 if(task==='execute-work')return {state:'unknown',message:'Review execution per service and dispatcher.',detail:'A ready Runtime alone does not qualify Frank registration or production authority.'};
 const accounts=resources.filter(r=>r.componentId==='matrix');
 if(!accounts.length)return {state:'attention',message:'Connect Matrix, then configure a room inbox.',detail:'Runtime, Frank and Hermes are optional for receiving Requests.'};
 if(accounts.some(r=>r.enabled!==false&&!current(r,now)))return {state:'unknown',message:'Matrix account needs a fresh status check.',detail:'Saved connections and existing keys are retained; receiving is configured per inbox.'};
 if(!accounts.some(r=>current(r,now)&&r.observation?.permission==='authenticated'))return {state:'attention',message:'Check a Matrix account before reviewing room receivers.',detail:'Saved connections and existing keys are retained; receiving is configured per inbox.'};
 return {state:'unknown',message:'Matrix account checked. Review receiving per inbox.',detail:'Room encryption and scoped receiver state are checked in Request intake.'};
}

function groupedChecks(id,checks,task,use){
 const find=key=>checks.find(c=>c.id===key);
 const software=find('software'),setup=find('setup');
 let health=find('health'),usage=find('task-use');
 if(id==='matrix'&&health?.value==='API reachable'&&find('account')){
  const account=find('account');health={...account,detail:'The homeserver API is reachable. '+account.detail};
 }
 if(task==='execute-work'&&['process-runtime','service-management'].includes(id))usage=find('admission')||usage;
 if(task==='execute-work'&&id==='frank')usage=find('worker')||usage;
 if(id==='hermes'){
  const reply=find('reply');usage={...reply,id:'model',value:use==='Reply tested'?'Reply tested previously':'Inference not verified',
   detail:'Hermes is optional for this task. '+(use==='Reply tested'?'Last successful reply: '+reply.value+'. ':'')+reply.detail,
   badge:use==='Reply tested'?'Historical':'Review',tone:'neutral'};
 }
 if(id==='devgraph')usage=find('read')||usage;
 return [{...software,label:'Software'},{...setup,label:'Saved setup'},{...health,label:'Health / dispatch'},{...usage,label:'Ready for this task'}];
}

/** URL-only presentation context; never a configuration or action request. */
export function configurationViewIntent(search=''){
 const p=new URLSearchParams(search),key=p.get('view');
 return {key:typeof key==='string'&&key.length>0&&key.length<=512&&!/[\x00-\x1f\x7f]/.test(key)?key:undefined,task:p.get('task')==='execute-work'?'execute-work':'receive-requests'};
}
export function configurationViewHref(key,task='receive-requests'){
 const p=new URLSearchParams(),intent=configurationViewIntent(new URLSearchParams({view:typeof key==='string'?key:'',task}).toString());
 if(intent.key)p.set('view',intent.key);p.set('task',intent.task);
 return '/settings?'+p.toString();
}
