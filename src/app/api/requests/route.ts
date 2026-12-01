import {requestsController} from "@/lib/requests/runtime.mjs";
import {normalizeNextRequest,readAction} from "@/lib/operator-http.mjs";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
function failure(error:unknown){const e=error as {code?:string;status?:number};return Response.json({error:e.code||"intake_unavailable"},{status:e.status||503,headers});}
export async function GET(request:Request){try{return Response.json(await requestsController.get(normalizeNextRequest(request)),{headers});}catch(e){return failure(e);}}
export async function POST(request:Request){try{const r=normalizeNextRequest(request);requestsController.admit(r,true);return Response.json(await requestsController.post(r,await readAction(request,{limit:8192,deadline:5000})),{headers});}catch(e){return failure(e);}}
