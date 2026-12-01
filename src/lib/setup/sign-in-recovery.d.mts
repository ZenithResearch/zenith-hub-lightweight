export function regenerateProviderSignIn(send:(request:Record<string,unknown>)=>Promise<unknown>,providerId:string|undefined,signIn?:{session_id?:string;status?:string}|null):Promise<unknown>;
