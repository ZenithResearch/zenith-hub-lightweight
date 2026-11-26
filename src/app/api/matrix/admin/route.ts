import {createMatrixAdminController} from "@/lib/matrix/admin-controller.mjs";
import {normalizeNextRequest,readAction} from "@/lib/operator-http.mjs";
import {setupRoot} from "@/lib/application/owner.mjs";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const key=Symbol.for("zenith.hub.matrix.admin.controllers");
const globals=globalThis as unknown as Record<symbol,Map<string,ReturnType<typeof createMatrixAdminController>>>;
const controllers=globals[key] ||=new Map();
const scope=JSON.stringify([process.env.ZENITH_OPERATOR_ORIGIN,setupRoot(process.env),process.env.ZENITH_HUB_SERVER_INSTANCE,process.env.ZENITH_MATRIX_ADMIN_BROKERS]);
if(!controllers.has(scope))controllers.set(scope,createMatrixAdminController({root:setupRoot(process.env)}));
const controller=controllers.get(scope)!;
const headers={"Cache-Control":"no-store","Pragma":"no-cache","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
function reply(result:{body:unknown;cookie?:string}){return Response.json(result.body,{headers:{...headers,...(result.cookie?{"Set-Cookie":result.cookie}:{})}});}
function failure(error:unknown){const e=error as {code?:string;status?:number};return Response.json({error:e.code?.startsWith("matrix_admin_")||["wrong_origin","cross_site_action"].includes(e.code||"")?e.code:"matrix_admin_unavailable"},{status:e.status||503,headers});}
export async function GET(request:Request){try{return reply(await controller.get(normalizeNextRequest(request)));}catch(e){return failure(e);}}
export async function POST(request:Request){try{const r=normalizeNextRequest(request);controller.admit(r,true);return reply(await controller.post(r,await readAction(request,{limit:8192,deadline:5000})));}catch(e){return failure(e);}}
