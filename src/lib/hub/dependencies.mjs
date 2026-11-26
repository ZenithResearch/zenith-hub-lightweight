/** Read-only action prerequisites from catalog contracts and fresh owner observations. */
const rows=value=>Array.isArray(value)?value:[];
function fresh(r,now){const age=now-Date.parse(r.observedAt);return !r.stale&&r.enabled!==false&&Number.isFinite(age)&&age>=-5000&&age<=30000;}
export function serviceReady(resources,id,now=Date.now()){
 return rows(resources).some(r=>r.componentId===id&&fresh(r,now)&&r.observation?.applicationReady===true);
}
export function dependencyGraph(catalog,resources,now=Date.now()){
 const nodes=rows(catalog).map(c=>{
  const found=rows(resources).filter(r=>r.componentId===c.id);
  const ready=serviceReady(resources,c.id,now);
  return {id:c.id,componentId:c.id,label:c.label,foundation:['hermes','matrix'].includes(c.id),
   status:ready?'Ready':found.length?found.some(r=>fresh(r,now))?'Needs configuration':'Needs a fresh check':'Not configured'};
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
  const configured=rows(resources).some(r=>r.componentId==='hermes'&&fresh(r,now)&&r.observation?.chatAvailable===true);
  nodes.push({id:'hermes-model',componentId:'hermes',label:'Model provider',status:configured?'Inference verified':'Choose and verify a provider',foundation:false});
  edges.push({from:'hermes-model',to:'hermes',kind:'configuration',label:'Required for replies after installation',satisfied:configured});
 }
 if(nodes.some(n=>n.id==='matrix')){
  const authenticated=rows(resources).some(r=>r.componentId==='matrix'&&fresh(r,now)&&r.observation?.permission==='authenticated'&&r.observation?.applicationReady===true);
  nodes.push({id:'matrix-account',componentId:'matrix',label:'Matrix account',status:authenticated?'Authenticated':'Sign in after connecting a homeserver',foundation:false});
  edges.push({from:'matrix-account',to:'matrix',kind:'configuration',label:'Required for rooms and messages',satisfied:authenticated});
 }
 return {nodes,edges};
}
