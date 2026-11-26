"use client";
import {useEffect,useState,type FormEvent} from 'react';
export type AdminPlan={id:string;instanceId:string;userId:string;mode:'request'|'administrator';requestId?:string;reason?:string;expiresAt:number;preserveSessions:true};
export type AdminOperation={id:string;userId:string;state:string;error?:string;preserveSessions:boolean};
export type AdministrationSnapshot={schema:string;csrf:string;instanceId:string;matrixEndpoint:string;brokerEndpoint:string;authenticated:boolean;keychainAvailable:boolean;expiresAt?:number;capabilities?:{requestRecovery:boolean;administratorRecovery:boolean};users?:{userId:string;administrator:boolean;deactivated:boolean;guest:boolean}[];roomCount?:number;requests?:{userId:string;requestId:string;status:string}[];operations?:AdminOperation[]};
export function MatrixAdministration({snapshot:s,plan,busy,error,onAuthenticate,onAuthenticateSaved,onRefresh,onLogout,onReview,onApply,onCancel,onReconcile,matrixSettingsHref}:{snapshot:AdministrationSnapshot;plan:AdminPlan|null;busy:boolean;error:string;onAuthenticate:(secret:string)=>void;onAuthenticateSaved:()=>void;onRefresh:()=>void;onLogout:()=>void;onReview:(fields:Record<string,unknown>)=>void;onApply:(password:string)=>void;onCancel:()=>void;onReconcile:(id:string)=>void;matrixSettingsHref:string}){
 const [secret,setSecret]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState('');
 const [selected,setSelected]=useState(''),[confirmed,setConfirmed]=useState(false),[reason,setReason]=useState('The account owner forgot their password.');
 useEffect(()=>{setPassword('');setConfirmation('');},[plan?.id,s.authenticated]);
 const pending=s.requests?.find(r=>r.userId===selected&&r.status==='pending'),mode=pending?'request':'administrator';
 const supported=mode==='request'?s.capabilities?.requestRecovery:s.capabilities?.administratorRecovery;
 const unresolved=s.operations?.some(o=>['submitted','pending','outcome_unknown'].includes(o.state));
 function signIn(e:FormEvent){e.preventDefault();const value=secret;setSecret('');onAuthenticate(value);}
 function apply(e:FormEvent){e.preventDefault();if(password!==confirmation)return;const value=password;setPassword('');setConfirmation('');onApply(value);}
 return <section data-hermes-context="exclude" aria-label="Private Matrix administration">
  <p>Homeserver: <strong>{s.matrixEndpoint}</strong></p>
  <p>Administration: {s.brokerEndpoint}</p>
  {error&&<p role="alert" className="zn-resource-dialog__error">{error}</p>}
  {!s.authenticated?<>
   <p>Sign in with the dedicated administration secret. This is separate from your Matrix account password.</p>
   {s.keychainAvailable&&<><button type="button" disabled={busy} onClick={onAuthenticateSaved}>{busy?'Signing in…':'Use saved admin secret'}</button><p>macOS may ask you to allow access to the existing Keychain entry.</p></>}
   <details><summary>Enter administration secret</summary><form onSubmit={signIn}>
    <label>Administration secret<input type="password" autoComplete="off" value={secret} minLength={32} maxLength={512} required disabled={busy} onChange={e=>setSecret(e.target.value)}/></label>
    <button type="submit" disabled={busy||!secret}>{busy?'Signing in…':'Sign in to administration'}</button>
   </form></details>
   <p>The secret is used only to open a short-lived admin session. It is not saved in the Hub database or browser storage.</p>
  </>:<>
   <div className="zn-your-hub__actions"><button disabled={busy} onClick={onRefresh}>Refresh accounts</button><button disabled={busy} onClick={onLogout}>End admin session</button></div>
   <p role="status">Administration connected · {s.users?.length||0} accounts · {s.roomCount||0} rooms. Existing rooms and sessions remain in place.</p>
   {plan?<form onSubmit={apply} aria-label="Review password recovery">
    <h3>Review password recovery</h3><p>Account: <strong>{plan.userId}</strong></p>
    <p><strong>Preserve existing sessions.</strong> This changes the account password. It does not delete rooms or account data, sign out existing devices, or recover encryption keys.</p>
    {plan.mode==='request'?<p>Uses the existing pending password-reset request.</p>:<p>Explicit administrator recovery: {plan.reason}</p>}
    <p>This review expires at {new Date(plan.expiresAt).toLocaleTimeString()}.</p>
    <label>New password<input type="password" autoComplete="new-password" value={password} minLength={12} maxLength={512} required disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
    <label>Confirm new password<input type="password" autoComplete="new-password" value={confirmation} minLength={12} maxLength={512} required disabled={busy} onChange={e=>setConfirmation(e.target.value)}/></label>
    {confirmation&&password!==confirmation&&<p role="status">The passwords do not match.</p>}
    <div className="zn-your-hub__actions"><button type="submit" disabled={busy||password.length<12||password!==confirmation}>{busy?'Checking recovery…':'Reset password and preserve sessions'}</button><button type="button" disabled={busy} onClick={onCancel}>Cancel review</button></div>
    <p>The new password is submitted once and is not retained in the review, database, logs or browser storage.</p>
   </form>:<form onSubmit={e=>{e.preventDefault();onReview({userId:selected,mode,confirmed,...(pending?{requestId:pending.requestId}:{reason})});}}>
    <h3>Recover an account</h3>
    <label>Account<select required value={selected} disabled={busy||unresolved} onChange={e=>{setSelected(e.target.value);setConfirmed(false);}}><option value="">Choose an account</option>{s.users?.filter(u=>!u.deactivated&&!u.guest).map(u=><option key={u.userId} value={u.userId}>{u.userId}{u.administrator?' · administrator':''}</option>)}</select></label>
    {selected&&<>{pending?<p>An existing pending password-reset request will be used.</p>:<><p>No pending reset request exists. This requires explicit administrator recovery.</p><label>Recovery reason<textarea required minLength={12} maxLength={512} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label></>}
     <label className="zn-matrix-setup__check"><input type="checkbox" checked={confirmed} disabled={busy||unresolved} onChange={e=>setConfirmed(e.target.checked)}/>I am authorized to recover {selected} and preserve its existing sessions.</label>
     {!supported&&<p role="status">This broker has not advertised the required session-preserving recovery capability. No reset can be submitted.</p>}
    </>}
    <button type="submit" disabled={busy||unresolved||!selected||!confirmed||!supported}>Review password recovery</button>
   </form>}
   {!!s.operations?.length&&<section aria-label="Retained recovery results"><h3>Recovery results</h3>{s.operations.map(o=><div key={o.id}>
    <strong>{o.userId}</strong><p role="status">{o.state==='applied'&&o.preserveSessions?'Password changed; existing sessions preserved.':o.state==='rejected'?'Recovery was rejected.':o.state==='outcome_unknown'?'Outcome is not confirmed. Check the receipt before attempting another recovery.':'Recovery '+o.state.replaceAll('_',' ')}</p>
    {o.error&&<p>{o.error.replaceAll('_',' ')}</p>}
    {['submitted','pending','outcome_unknown'].includes(o.state)&&<button disabled={busy} onClick={()=>onReconcile(o.id)}>Check recovery receipt</button>}
   </div>)}</section>}
  </>}
  <p><a href={matrixSettingsHref}>Return to Matrix sign-in →</a></p>
 </section>;
}
