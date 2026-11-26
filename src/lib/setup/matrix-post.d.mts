/** Operation-specific response decoding stays with the Matrix controller consumer. */
export function postMatrixAction<TSession>(fetcher:typeof fetch,body:Record<string,unknown>,options:{csrf:string;onSession:(session:TSession)=>void}):Promise<any>;
export function matrixActionFeedback(action:string,result?:{state:string;error?:string}):{error?:string;notice?:string};
