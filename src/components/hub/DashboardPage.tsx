"use client";
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {HubDashboard,type DashboardSection} from '@/vendor/zenith-ui/MainHub/HubDashboard';
import {isRequestsModel} from '@/vendor/zenith-ui/Requests/RequestsTypes';
import {isCasesModel} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {caseViewScope} from '@/lib/cases/view-cache.mjs';
import {dashboardRequests,dashboardCases} from '@/lib/hub/dashboard-read.mjs';
import {hubStatusReader} from '@/lib/hub/status-reader.mjs';
import {entryNavigationComplete} from '@/lib/setup/entry-navigation.mjs';
import {visiblePoll} from '@/lib/hub/visible-poll.mjs';
const loading=():DashboardSection=>({state:'loading',items:[]});
async function readCases(params:Record<string,string>,signal?:AbortSignal){
 const query=new URLSearchParams(params),response=await fetch('/api/cases'+(query.size?'?'+query:''),{cache:'no-store',signal:AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(20000)])});
 const value=await response.json();if(!response.ok)throw Error(value?.error||'case_read_unavailable');return value;
}
export function DashboardPage(){
 const router=useRouter(),[requests,setRequests]=useState<DashboardSection>(loading),[cases,setCases]=useState<DashboardSection>(loading),[busy,setBusy]=useState(true),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  entryNavigationComplete();
  let active=true,request:AbortController|null=null,deadline:ReturnType<typeof setTimeout>|undefined;
  function clearLease(){if(deadline!==undefined){clearTimeout(deadline);deadline=undefined;}}
  async function load(){
   if(!active||request)return;
   const controller=new AbortController();request=controller;clearLease();setBusy(true);setRequests(loading());setCases(loading());
   const current=()=>active&&request===controller&&!controller.signal.aborted;
   await Promise.allSettled([
    hubStatusReader.read('/api/requests/inboxes',{signal:controller.signal}).then(value=>{if(current())setRequests(dashboardRequests(value,isRequestsModel));}).catch(()=>{if(current())setRequests({state:'unavailable',items:[],note:'Recent requests could not be checked. Your intake setup is retained.'});}),
    dashboardCases({read:readCases,isCasesModel,caseViewScope,signal:controller.signal}).then(result=>{
     if(!current())return;
     if(result.until!==null&&result.until<=Date.now()){setCases({state:'access-required',items:[],note:'Reader access expired. Open Cases to check current access.'});return;}
     setCases(result.section);
     if(result.until!==null)deadline=setTimeout(()=>{if(active)setCases({state:'access-required',items:[],note:'Reader access expired. Open Cases to check current access.'});},Math.min(2147483647,result.until-Date.now()));
    }).catch(()=>{if(current())setCases({state:'unavailable',items:[],note:'Open Cases could not be checked with the current reader. Open Cases to review access or retry.'});})
   ]);
   if(current()){request=null;setBusy(false);}
  }
  const stop=visiblePoll(load,{interval:30000});
  const unsubscribe=hubStatusReader.subscribe(()=>{request?.abort();request=null;clearLease();setRequests(loading());setCases(loading());void load();});
  return()=>{active=false;request?.abort();clearLease();stop();unsubscribe();};
 },[refresh]);
 return <HubDashboard requests={requests} cases={cases} busy={busy} onRefresh={()=>setRefresh(v=>v+1)} onNavigate={href=>router.push(href)}/>;
}
