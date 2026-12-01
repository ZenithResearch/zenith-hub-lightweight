"use client";
import type {HermesSignIn} from './HermesModelPicker.tsx';
import {providerSignInExpired} from './provider-sign-in-state.ts';
export function ProviderSignInPanel({signIn,disabled,onPoll,onCancel,onRegenerate}:{signIn:HermesSignIn;disabled:boolean;onPoll:()=>void;onCancel:()=>void;onRegenerate?:()=>void}){
 const expired=providerSignInExpired(signIn);
 return <div className="zn-welcome__signin">
  {expired?<p role="status">This sign-in expired or ended. Generate a new code to continue.</p>:<>
   <a href={signIn.verification_url} target="_blank" rel="noreferrer">Open provider sign-in ↗</a>
   {signIn.user_code&&<p>Enter code: <strong>{signIn.user_code}</strong></p>}
   <p>Sign-in: {signIn.status||'pending'}</p>
  </>}
  {!expired&&<button type="button" disabled={disabled} onClick={onPoll}>Check sign-in</button>}
  {onRegenerate&&<button type="button" disabled={disabled} onClick={onRegenerate}>Regenerate sign-in</button>}
  <button type="button" disabled={disabled} onClick={onCancel}>Clear sign-in</button>
 </div>;
}
