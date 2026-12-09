"use client";
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {HubDestination} from '@/vendor/zenith-ui/MainHub/HubDashboard';
import type {HubWorkSource} from '@/vendor/zenith-ui/MainHub/MainHub';
import {hubStatusReader} from '@/lib/hub/status-reader.mjs';
import {projectMainHub} from '@/lib/hub/main-view.mjs';
import {visiblePoll} from '@/lib/hub/visible-poll.mjs';
export function ProjectManagementPage({view='projects'}:{view?:string}){
 const router=useRouter(),[sources,setSources]=useState<HubWorkSource[]>([]),[state,setState]=useState('loading');
 useEffect(()=>{
  let active=true,request:AbortController|null=null;
  async function load(){if(!active||request)return;const controller=new AbortController();request=controller;
   const current=()=>active&&request===controller&&!controller.signal.aborted;
   try{
   const value=await hubStatusReader.read('/api/hub',{signal:controller.signal});
   if(value?.schema!=='zenith.hub-overview.v1'||!Array.isArray(value.resources))throw Error('hub_unavailable');
   const keys=new Set(['devgraph',...value.resources.filter((r:any)=>r.componentId==='devgraph').map((r:any)=>r.key),...(value.installedSoftware||[]).filter((r:any)=>r.componentId==='devgraph').map((r:any)=>r.key)]);
   const work=projectMainHub({hub:value,includeConversations:false,inspectionState:'unavailable'}).work.filter((r:HubWorkSource)=>keys.has(r.key));
   if(current()){setSources(work);setState('available');}
  }catch{if(current()){setSources([]);setState('unavailable');}}finally{if(request===controller)request=null;}}
  const stop=visiblePoll(load,{interval:30000});const invalidate=hubStatusReader.subscribe(()=>{request?.abort();request=null;setSources([]);setState('loading');void load();});return()=>{active=false;request?.abort();stop();invalidate();};
 },[]);
 const chosen=['projects','roadmap','issues'].includes(view)?view:'projects';
 return <HubDestination title="Project Management" description="Projects, Roadmap and Issues stay with Devgraph." onNavigate={href=>router.push(href)} views={['projects','roadmap','issues'].map(v=>({label:v==='projects'?'Projects':v==='roadmap'?'Roadmap':'Issues',href:'/hub/projects'+(v==='projects'?'':'?view='+v),active:v===chosen}))}>
  <h2>{chosen==='projects'?'Projects':chosen==='roadmap'?'Roadmap':'Issues'}</h2>
  <p>This Hub does not yet embed the Devgraph {chosen} view. Use the connected service to read or manage that work.</p>
  {state==='loading'?<p role="status">Checking saved Devgraph connections…</p>:state==='unavailable'?<p role="status">Devgraph connections could not be checked. Your saved setup is retained in Settings.</p>:<div className="zn-destination__sources">{sources.map(s=><article key={s.key} className="zn-destination__source"><h3>{s.name}</h3><p className="zn-destination__state">{s.status}</p><p>{s.message}</p><div>{s.openHref&&<a href={s.openHref} target="_blank" rel="noreferrer">Open Devgraph ↗</a>}<a href={s.settingsHref} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){e.preventDefault();router.push(s.settingsHref);}}}>Connection settings →</a></div></article>)}</div>}
  <p>Requests and Cases belong to Operations. Opening a Devgraph view does not create or convert a Case.</p>
 </HubDestination>;
}
