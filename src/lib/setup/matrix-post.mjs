import {hubStatusReader} from '../hub/status-reader.mjs';
/** Refresh only an explicitly rejected CSRF token. Ambiguous or accepted actions are never replayed. */
export async function postMatrixAction(fetcher,body,{csrf,onSession}){
 const changed=!['refresh','review-login','review-access-token','review-register','review-create-room','cancel'].includes(body.operation);if(changed)hubStatusReader.invalidate();
 try{
 const post=token=>fetcher('/api/matrix',{method:'POST',headers:{'content-type':'application/json','x-zenith-csrf':token},body:JSON.stringify({schema:'zenith.hub-matrix-action.v1',...body})});
 let response=await post(csrf),value=await response.json();
 if(response.status===403&&value.error==='cross_site_action'){
  const fresh=await fetcher('/api/matrix',{cache:'no-store'}),session=await fresh.json();
  if(fresh.ok&&session.schema==='zenith.hub-matrix.v1'&&typeof session.csrf==='string'&&session.csrf!==csrf){onSession(session);response=await post(session.csrf);value=await response.json();}
 }
 if(!response.ok)throw Error(value.error||'matrix_setup_unavailable');
 return value;
 }finally{if(changed)hubStatusReader.invalidate();}
}

/** HTTP success may contain a rejected/uncertain action; keep that outcome visible. */
export function matrixActionFeedback(action,result){
 if(result?.state==='complete')return {notice:action==='login'?'Signed in. Account and room checks are shown below.':'Reviewed action completed.'};
 if(action==='login'&&result?.state==='failed'&&result.error==='matrix_permission_denied')return {error:'Sign-in was rejected by the homeserver. Check your Matrix username and password, then review another attempt.'};
 if(action==='login'&&result?.state==='failed')return {error:'Sign-in failed: '+(result.error||'matrix_sign_in_failed').replaceAll('_',' ')+'.'};
 return {error:'The '+(action||'reviewed action').replaceAll('-',' ')+' outcome is '+(result?.state||'unknown')+'. Check the current account and retained action result before trying again.'};
}
