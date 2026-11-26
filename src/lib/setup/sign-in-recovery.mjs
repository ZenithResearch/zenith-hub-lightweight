/** Replaces an unfinished device-code flow; it never logs out a configured provider. */
export async function regenerateProviderSignIn(send,providerId,signIn){
 if(typeof providerId!=='string'||!providerId)throw Error('Choose a provider before regenerating sign-in.');
 if(signIn?.status==='approved')throw Error('This sign-in is already approved.');
 if(signIn?.session_id)await send({action:'oauth-cancel',sessionId:signIn.session_id});
 return send({action:'oauth-start',providerId});
}
