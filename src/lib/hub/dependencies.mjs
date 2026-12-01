import {resourceStatus} from './resources.mjs';
/** Read-only action prerequisites from catalog contracts and fresh owner observations. */
const rows=value=>Array.isArray(value)?value:[];
function fresh(r,now){const age=now-Date.parse(r.observedAt);return !r.stale&&!r.observation?.error&&r.enabled!==false&&Number.isFinite(age)&&age>=-5000&&age<=30000;}
export function serviceReady(resources,id,now=Date.now()){
 return rows(resources).some(r=>r.componentId===id&&fresh(r,now)&&r.configured!==false&&!(r.mode==='install'&&r.running===false)&&!['credential-required','authentication_failed','access_denied'].includes(r.observation?.permission)&&r.observation?.reachable!==false&&r.observation?.applicationReady===true);
}
// Hermes exposes chat capability rather than the work-service admission contract.
function hermesRepliesReady(r,now){return fresh(r,now)&&r.configured!==false&&!(r.mode==='install'&&r.running===false)&&r.observation?.reachable===true&&r.observation?.chatAvailable===true&&r.replyTest?.valid===true;}
export function dependencyGraph(catalog,resources,now=Date.now()){
 const nodes=rows(catalog).map(c=>{
  const found=rows(resources).filter(r=>r.componentId===c.id);
  const ready=c.id==='hermes'?found.some(r=>hermesRepliesReady(r,now)):serviceReady(resources,c.id,now);
  const statuses=found.map(r=>resourceStatus(r,now));
  return {id:c.id,componentId:c.id,label:c.label,foundation:['hermes','matrix'].includes(c.id),
   status:found.length>1?found.length+' saved instances · '+found.filter(r=>c.id==='hermes'?hermesRepliesReady(r,now):serviceReady([r],c.id,now)).length+' checked ready':found.length?statuses[0]:'Not configured'};
 });
 const edges=[];
 for(const c of rows(catalog)){
  for(const required of rows(c.serviceRequirements))if(nodes.some(n=>n.id===required))edges.push({from:required,to:c.id,kind:'execution',label:'Ready service required for execution',satisfied:serviceReady(resources,required,now)});
  for(const required of rows(c.packageDependencies)){
   const id='package:'+required,entry=nodes.find(n=>n.id===required);
   if(!nodes.some(n=>n.id===id))nodes.push({id,label:(entry?.label||required)+' client package',status:'Included in software bundle',foundation:false});
   edges.push({from:id,to:c.id,kind:'package',label:'Bundled software dependency',satisfied:true});
  }
 }
 if(nodes.some(n=>n.id==='hermes')){
  const receivers=rows(resources).filter(r=>r.componentId==='hermes');
  const configured=receivers.some(r=>hermesRepliesReady(r,now)),api=receivers.some(r=>fresh(r,now)&&r.observation?.chatAvailable===true),saved=receivers.some(r=>r.enabled!==false&&r.configured===true);
  nodes.push({id:'hermes-model',componentId:'hermes',label:'Model provider',status:configured?'Successful reply recorded':api?'API available · reply not tested':saved?'Configured · check connection':'Choose and verify a provider',foundation:false});
  edges.push({from:'hermes-model',to:'hermes',kind:'configuration',label:'Model reply test after provider configuration',satisfied:configured});
 }
 if(nodes.some(n=>n.id==='matrix')){
  const authenticated=rows(resources).some(r=>r.componentId==='matrix'&&fresh(r,now)&&r.observation?.permission==='authenticated'&&r.observation?.applicationReady===true);
  nodes.push({id:'matrix-account',componentId:'matrix',label:'Matrix account',status:authenticated?'Authenticated':'Sign in after connecting a homeserver',foundation:false});
  edges.push({from:'matrix-account',to:'matrix',kind:'configuration',label:'Required for rooms and messages',satisfied:authenticated});
 }
 return {nodes,edges};
}
