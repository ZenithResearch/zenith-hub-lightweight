import {casesControllerForEnv} from '@/lib/cases/runtime.mjs';
import {admitCaseReadRequest,caseReadFailure} from '@/lib/cases/controller.mjs';
import {normalizeNextRequest,readAction} from '@/lib/operator-http.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};

export async function POST(request:Request){
  try{
    const admitted=normalizeNextRequest(request);
    admitCaseReadRequest(admitted);
    if(request.headers.get('origin')!==new URL(admitted.url).origin){
      return Response.json({error:'case_read_wrong_origin'},{status:403,headers});
    }
    if(request.headers.get('content-type')?.split(';')[0]?.trim()!=='application/json'){
      return Response.json({error:'invalid_case_read'},{status:400,headers});
    }
    const action=await readAction(request,{limit:18000});
    return Response.json(await (await casesControllerForEnv()).initialRelease(admitted,action),{headers});
  }catch(error){
    const failure=caseReadFailure(error);
    return Response.json(failure.body,{status:failure.status,headers});
  }
}
