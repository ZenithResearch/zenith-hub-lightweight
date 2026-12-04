import {casesControllerForEnv} from '@/lib/cases/runtime.mjs';
import {admitCaseReadRequest,caseReadFailure} from '@/lib/cases/controller.mjs';
import {normalizeNextRequest} from '@/lib/operator-http.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request){
 try{const normalized=normalizeNextRequest(request);admitCaseReadRequest(normalized);return Response.json(await (await casesControllerForEnv()).get(normalized),{headers});}
 catch(error){const failure=caseReadFailure(error);return Response.json(failure.body,{status:failure.status,headers});}
}
