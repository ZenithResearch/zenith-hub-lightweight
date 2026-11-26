"use client";

import {useCallback, useEffect, useState} from 'react';
import {ProcessExample,type Workspace,type Review} from '@/vendor/zenith-ui/ProcessExample/ProcessExample';

export default function ExamplePage() {
  const [token,setToken] = useState('');
  const [state,setState] = useState<Workspace>();
  const [plan,setPlan] = useState<Review>();
  const [busy,setBusy] = useState(false);
  const [verified,setVerified] = useState('');
  const [error,setError] = useState('');
  const call = useCallback(async (operation:string, key?:string) => {
    const response = await fetch('/api/hub', {method:'POST', cache:'no-store',
      headers:{'content-type':'application/json','x-zenith-csrf':token},
      body:JSON.stringify({schema:'zenith.hub-action.v1',operation:'example-'+operation,...(key ? {key} : {})})});
    const body = await response.json();
    if (response.status===403 && operation==='status' && body.error==='cross_site_action') {
      const session=await fetch('/api/hub',{cache:'no-store'}).then(r=>r.json());
      if(session.csrf && session.csrf!==token){setToken(session.csrf);return;}
    }
    if (!response.ok) throw Error(body.error || 'Hub could not complete the operation');
    return body;
  }, [token]);
  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/hub',{cache:'no-store',signal:abort.signal}).then(r=>r.json()).then(v=>{
      if (!v.csrf) throw Error('Local Hub is unavailable');
      setToken(v.csrf);
    }).catch(e=>{if (!abort.signal.aborted) setError(e.message);});
    return ()=>abort.abort();
  }, []);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = () => call('status').then(v=>{if(active && v) setState(v);}).catch(e=>{if(active) setError(e.message);});
    void refresh();
    const timer = setInterval(refresh, 2500);
    return ()=>{active=false;clearInterval(timer);};
  }, [token,call]);
  async function act(op:string,key?:string) {
    setBusy(true);setError('');
    try {
      const value = await call(op,key);
      if (op === 'review') setPlan(value);
      else if (op === 'verify') setVerified(value.receiptId);
      else {setState(value);setPlan(undefined);}
    } catch(e) {setError(e instanceof Error ? e.message : 'Operation failed');}
    finally {setBusy(false);}
  }
  return <ProcessExample state={state} plan={plan} busy={busy} verified={verified} error={error} act={(op,key)=>void act(op,key)} onCancel={()=>setPlan(undefined)}/>;
}
