"use client";
import {useEffect,useRef,useState} from 'react';
import {MatrixAdministration,type AdministrationSnapshot,type AdminPlan} from '@/vendor/zenith-ui/MatrixAdmin/MatrixAdministration';
import {ResourceCanvas,ResourceFlow} from '@/vendor/zenith-ui/YourHub/YourHub';
import {useRouter} from 'next/navigation';
const messages:Record<string,string>={matrix_admin_authentication_rejected:'The administration secret was not accepted. It is separate from your Matrix password.',matrix_admin_keychain_unavailable:'The saved administration secret could not be read. Allow the macOS prompt or enter it privately below.',matrix_admin_keychain_authority_changed:'The configured local administration process could not be verified. The saved secret was not released.',matrix_admin_session_expired:'Your administration session expired. Sign in again to continue.',matrix_admin_unavailable:'The administration broker is unavailable. The homeserver connection is unchanged.',matrix_admin_preservation_unavailable:'This broker cannot confirm session-preserving recovery. No password change was submitted.',matrix_admin_review_expired:'This recovery review expired. Review the account again before submitting.',matrix_admin_review_changed:'The account or administration binding changed. Review it again before submitting.',matrix_admin_reconciliation_required:'An earlier recovery needs a receipt check before another can run.',matrix_admin_reset_not_pending:'That reset request is no longer pending. Refresh the account view.',matrix_admin_outcome_unknown:'The password-change outcome is not confirmed. Use Check recovery receipt; do not submit another reset.'};
export function MatrixAdministrationPage({instanceId}:{instanceId:string}){
 const router=useRouter(),[snapshot,setSnapshot]=useState<AdministrationSnapshot|null>(null),[plan,setPlan]=useState<AdminPlan|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const latest=useRef(snapshot);latest.current=snapshot;
 const address='/api/matrix/admin?instanceId='+encodeURIComponent(instanceId);
 async function decode(r:Response){const value=await r.json();if(!r.ok)throw Error(value.error||'matrix_admin_unavailable');return value;}
 async function load(){const value=await decode(await fetch(address,{cache:'no-store'}));if(value.schema!=='zenith.hub-matrix-admin.v1')throw Error('matrix_admin_unavailable');latest.current=value;setSnapshot(value);if(!value.authenticated)setPlan(null);return value;}
 useEffect(()=>{let active=true;void (async()=>{try{const v=await decode(await fetch(address,{cache:'no-store'}));if(active){latest.current=v;setSnapshot(v);}}catch(e){if(active)setError(messages[(e as Error).message]||(e as Error).message.replaceAll('_',' '));}})();return()=>{active=false;};},[address]);
 async function send(fields:Record<string,unknown>){
  const body=JSON.stringify({schema:'zenith.hub-matrix-admin-action.v1',instanceId,...fields});
  const post=(csrf:string)=>fetch('/api/matrix/admin',{method:'POST',headers:{'content-type':'application/json','x-zenith-csrf':csrf},body});
  let r=await post(latest.current?.csrf||''),v=await r.json();
  // Only a CSRF rejection before execution can be retried. Unknown mutations are reconciled by ID.
  if(r.status===403&&v.error==='cross_site_action'){const old=latest.current?.csrf,fresh=await load();if(fresh.csrf!==old){r=await post(fresh.csrf);v=await r.json();}}
  if(!r.ok)throw Error(v.error||'matrix_admin_unavailable');return v;
 }
 async function perform(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');try{await fn();}catch(e){const code=(e as Error).message;setError(messages[code]||code.replaceAll('_',' '));await load().catch(()=>{});}finally{setBusy(false);}}
 const accept=(v:AdministrationSnapshot)=>{latest.current=v;setSnapshot(v);};
 const matrixSettingsHref='/settings?matrix='+encodeURIComponent(instanceId);
 return <ResourceCanvas paused><main id="hub-main" data-hermes-context="exclude"><ResourceFlow title="Matrix administration" eyebrow="SETTINGS & CONFIGURATION" onClose={()=>router.push(matrixSettingsHref)}>
  {!snapshot?<p role="status">{error||'Reading administration connection…'}</p>:<MatrixAdministration snapshot={snapshot} plan={plan} busy={busy} error={error} matrixSettingsHref={matrixSettingsHref}
   onAuthenticate={secret=>void perform(async()=>{accept(await send({operation:'authenticate',secret}));setPlan(null);})}
   onAuthenticateSaved={()=>void perform(async()=>{accept(await send({operation:'authenticate-saved'}));setPlan(null);})}
   onRefresh={()=>void perform(async()=>accept(await send({operation:'refresh'})))}
   onLogout={()=>void perform(async()=>{accept(await send({operation:'logout'}));setPlan(null);})}
   onReview={fields=>void perform(async()=>setPlan((await send({operation:'review-recovery',...fields})).plan))}
   onApply={secret=>void perform(async()=>{const value=await send({operation:'apply-recovery',planId:plan!.id,secret});accept(value);setPlan(null);})}
   onCancel={()=>void perform(async()=>{accept(await send({operation:'cancel-review',planId:plan!.id}));setPlan(null);})}
   onReconcile={id=>void perform(async()=>accept(await send({operation:'reconcile',planId:id})))}/>}
 </ResourceFlow></main></ResourceCanvas>;
}
