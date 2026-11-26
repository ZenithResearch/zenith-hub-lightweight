/** Refresh only an explicitly rejected CSRF token. Ambiguous or accepted actions are never replayed. */
export async function postMatrixAction(fetcher,body,{csrf,onSession}){
 const post=token=>fetcher('/api/matrix',{method:'POST',headers:{'content-type':'application/json','x-zenith-csrf':token},body:JSON.stringify({schema:'zenith.hub-matrix-action.v1',...body})});
 let response=await post(csrf),value=await response.json();
 if(response.status===403&&value.error==='cross_site_action'){
  const fresh=await fetcher('/api/matrix',{cache:'no-store'}),session=await fresh.json();
  if(fresh.ok&&session.schema==='zenith.hub-matrix.v1'&&typeof session.csrf==='string'&&session.csrf!==csrf){onSession(session);response=await post(session.csrf);value=await response.json();}
 }
 if(!response.ok)throw Error(value.error||'matrix_setup_unavailable');
 return value;
}
