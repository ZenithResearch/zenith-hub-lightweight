export function providerSignInExpired(signIn:{status?:string;expires_at?:number},now=Date.now()){
 if(signIn.status==='approved')return false;
 if(['expired','cancelled','denied','failed','error'].includes(signIn.status||''))return true;
 const expiry=signIn.expires_at;
 return typeof expiry==='number'&&Number.isFinite(expiry)&&now>=(expiry>1e12?expiry:expiry*1000);
}
