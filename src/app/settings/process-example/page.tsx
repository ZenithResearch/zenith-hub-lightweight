"use client";

import {useCallback, useEffect, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {hubStatusReader} from '@/lib/hub/status-reader.mjs';
import {ProcessExample,type Workspace,type Review} from '@/vendor/zenith-ui/ProcessExample/ProcessExample';

export default function ExamplePage() {
  const router=useRouter(),statusEpoch=useRef(0);
  const statusRequest=useRef<AbortController|null>(null),actionRunning=useRef(false);
  const [token,setToken] = useState('');
  const [state,setState] = useState<Workspace>();
  const [plan,setPlan] = useState<Review>();
  const [busy,setBusy] = useState(false);
  const [verified,setVerified] = useState('');
  const [error,setError] = useState('');
  const call = useCallback(async (operation:string, key?:string, signal?:AbortSignal) => {
    const response = await fetch('/api/hub', {method:'POST', cache:'no-store', signal,
      headers:{'content-type':'application/json','x-zenith-csrf':token},
      body:JSON.stringify({schema:'zenith.hub-action.v1',operation:'example-'+operation,...(key ? {key} : {})})});
    const body = await response.json();
    if (response.status===403 && operation==='status' && body.error==='cross_site_action') {
      const session=await hubStatusReader.read('/api/hub',{signal,force:true});
      if(session.csrf && session.csrf!==token){setToken(session.csrf);return;}
    }
    if (!response.ok) throw Error(body.error || 'Hub could not complete the operation');
    return body;
  }, [token]);
  useEffect(() => {
    const abort = new AbortController();
    hubStatusReader.read('/api/hub',{signal:abort.signal}).then(v=>{
      if (!v.csrf) throw Error('Local Hub is unavailable');
      setToken(v.csrf);
    }).catch(e=>{if (!abort.signal.aborted) setError(e.message);});
    return ()=>abort.abort();
  }, []);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = async () => {
      if(document.hidden||statusRequest.current)return;
      const abort=new AbortController(),epoch=statusEpoch.current;statusRequest.current=abort;
      try{const value=await call('status',undefined,AbortSignal.any([abort.signal,AbortSignal.timeout(20000)]));if(active&&value&&epoch===statusEpoch.current)setState(value);}
      catch(e){if(active&&!abort.signal.aborted)setError(e instanceof Error?e.message:'Status unavailable');}
      finally{if(statusRequest.current===abort)statusRequest.current=null;}
    };
    void refresh();
    let lastStatus=Date.now();
    const timer = setInterval(()=>{if(actionRunning.current||Date.now()-lastStatus>=15000){lastStatus=Date.now();void refresh();}},2500);
    return ()=>{active=false;clearInterval(timer);statusRequest.current?.abort();statusRequest.current=null;};
  }, [token,call]);
  async function act(op:string,key?:string) {
    if(actionRunning.current)return;actionRunning.current=true;statusEpoch.current++;statusRequest.current?.abort();hubStatusReader.invalidate();
    setBusy(true);setError('');
    try {
      const value = await call(op,key);
      if (op === 'review') setPlan(value);
      else if (op === 'verify') setVerified(value.receiptId);
      else {setState(value);setPlan(undefined);}
    } catch(e) {setError(e instanceof Error ? e.message : 'Operation failed');}
    finally {statusEpoch.current++;statusRequest.current?.abort();hubStatusReader.invalidate();actionRunning.current=false;setBusy(false);}
  }
  // This consumer owns routing; library links remain ordinary anchors outside the Hub.
  return <div style={{display:'contents'}} onClickCapture={event=>{
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const link=event.target instanceof Element?event.target.closest('a'):null,href=link?.getAttribute('href');
    if(href?.startsWith('/')&&!href.startsWith('//')&&!link?.hasAttribute('download')&&(!link?.getAttribute('target')||link.getAttribute('target')==='_self')){event.preventDefault();router.push(href);}
  }}><ProcessExample state={state} plan={plan} busy={busy} verified={verified} error={error} act={(op,key)=>void act(op,key)} onCancel={()=>setPlan(undefined)}/></div>;
}
