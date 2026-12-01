/** Credential-free display only. No app grouping changes instance/copy identity or authority. */
const rows=v=>Array.isArray(v)?v:[];
const text=(v,fallback='')=>typeof v==='string'?v.slice(0,512):fallback;
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
function entry(r,now){
 const o=r.observation||{},at=stamp(r.observedAt),age=now-Date.parse(at),fresh=!r.stale&&!o.error&&at&&age>=-5000&&age<=30000,enabled=r.enabled!==false;
 const check=(label,value,detail='',tone='neutral')=>({label,value,detail,tone});
 const checks=[check(r.mode==='connect'?'Software ownership':'Local installation',r.mode==='connect'?'Existing external service':r.installed===true?'Installed':r.installed===false?'Installation incomplete':'Not verified',r.mode==='connect'?'Connecting does not install or adopt the service.':'Installation is separate from configuration and service checks.'),check('Saved setup',r.configured===false?'Needs configuration':'Connection retained',text(r.endpoint)||'Instance '+text(r.instanceId,r.key))];
 const health=!enabled?'Connection disabled':!fresh?'Needs a fresh check':o.reachable===true?'API reachable':o.reachable===false?'Unavailable':'Not verified';
 checks.push(check(r.componentId==='matrix'?'Homeserver connection':r.componentId==='frank'?'Worker health':'API connection',r.componentId==='frank'?'No generic daemon check':health,at?'Last observed '+at:'No current observation',enabled&&fresh&&o.reachable===true&&r.componentId!=='frank'?'good':'neutral'));
 if(r.componentId==='hermes'){
  checks.push(check('Model provider',r.backendConfigured||r.config?.modelName?'Saved':'Not verified',[text(r.config?.providerId),text(r.config?.modelName)].filter(Boolean).join(' · ')||'Review the saved provider in Hermes configuration.'));
  checks.push(check('Last successful test reply',r.replyTest?.valid===true&&stamp(r.replyTest.observedAt)?r.replyTest.observedAt:'Not verified for this configuration','API capabilities alone do not prove inference. A saved reply test is historical evidence; use Hermes to check a new reply.',r.replyTest?.valid===true?'good':'neutral'));
 }else if(r.componentId==='matrix'){
  checks.push(check('Account & device',!enabled?'Disabled':!fresh?'Needs a fresh check':o.permission==='authenticated'?'Authenticated':o.permission==='session-expired'?'Session expired':'Not authenticated','Open Matrix configuration for the exact saved account/device identity and session controls.',enabled&&fresh&&o.permission==='authenticated'?'good':'neutral'));
  checks.push(check('Rooms & encryption','Check the selected room','Homeserver discovery and account authentication do not prove room decryption. Imported tokens do not import another device’s keys.'));
 }else if(r.componentId==='frank'){
  checks.push(check('Actor / provider registration','Not qualified by this Hub','Use the owning Runtime and Frank configuration. Generic Hub setup does not provision production actor/provider bindings or check a worker daemon.'));
 }else if(['process-runtime','service-management'].includes(r.componentId)){
  checks.push(check(r.componentId==='process-runtime'?'Runtime readiness':'Service readiness',!enabled?'Connection disabled':!fresh?'Needs a fresh check':o.applicationReady===true?'Ready':o.applicationReady===false?'Not ready':'Not checked',fresh?text(o.readinessReason,'No specific admission reason was reported.'):'A stale observation is not current readiness.',enabled&&fresh&&o.applicationReady===true?'good':enabled&&fresh&&o.applicationReady===false?'warn':'neutral'));
  if(r.componentId==='service-management')checks.push(check('Request receiving','Managed per inbox','Room registration leaves receiving off. Review each room’s actual scoped receiver state under Request intake. A healthy Service connection does not enable receiving.'));
 }else if(r.componentId==='devgraph')checks.push(check('Read access',enabled&&fresh&&o.applicationReady===true?'Verified':'Not currently verified','Scoped write authorization is separate; this view does not change it.',enabled&&fresh&&o.applicationReady===true?'good':'neutral'));
 let openHref;try{const u=new URL(r.endpoint);if(r.componentId==='devgraph'&&enabled&&fresh&&o.applicationReady===true&&((u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port)||u.protocol==='https:')&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/')openHref=u.origin;}catch{}
 return {openHref,key:r.key,label:r.label,kind:'instance',identity:text(r.instanceId,r.key),software:r.mode==='connect'?'External':r.installed===true?'Installed':'Not verified',saved:r.configured===false?'Incomplete':'Saved',health:r.componentId==='frank'?'Worker not checked':health,checks};
}
export function configurationOverview(snapshot,now=Date.now()){
 const order=['hermes','matrix','service-management','process-runtime','frank','devgraph'];
 return rows(snapshot?.catalog).slice().sort((a,b)=>(order.indexOf(a.id)<0?99:order.indexOf(a.id))-(order.indexOf(b.id)<0?99:order.indexOf(b.id))).map(c=>{
  const resources=rows(snapshot.resources).filter(r=>r.componentId===c.id),copies=rows(snapshot.installedSoftware).filter(r=>r.componentId===c.id);
  const entries=[...resources.map(r=>entry(r,now)),...copies.map(copy=>({key:copy.key,label:copy.label+' · '+copy.version,kind:'copy',identity:text(copy.copyId,copy.key),software:copy.stale?'Previously inspected':'Installed',saved:'No instance implied',health:'Not qualified',checks:[{label:'Inspected software copy',value:copy.stale?'Needs a fresh inspection':'Installation verified',detail:'Copy '+text(copy.copyId,copy.key)+' · version '+text(copy.version),tone:copy.stale?'neutral':'good'},{label:'Service / worker configuration',value:'Checked separately',detail:c.id==='frank'?'Frank has no generic daemon endpoint. Production actor/provider bindings must be configured through the owning Runtime and Frank.':'This copy is not automatically associated with a saved connection or active service.',tone:'neutral'}]}))];
  if(!entries.length)entries.push({key:'catalog:'+c.id,label:c.label,kind:'available',identity:c.id,software:'Not verified',saved:'No saved instance',health:'Not checked',checks:[{label:'Setup',value:'No saved instance',detail:'Inspect existing software and services before adding another copy. Unknown inspection does not establish absence.',tone:'neutral'}],addBlocked:['frank','process-runtime','service-management'].includes(c.id)&&snapshot.softwareInspection!=='complete'});
  return {id:c.id,label:c.label,description:c.description,entries};
 });
}
