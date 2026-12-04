import { normalizeNextRequest, readAction } from "@/lib/operator-http.mjs";
import { OperatorError } from "@/lib/pilot-controller.mjs";
import { createProcedureWorkspace, PROCEDURE_REQUEST_LIMIT } from "@/lib/procedure-workspace.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const controller = createProcedureWorkspace();
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function rejected(error: unknown) {
  return Response.json({ error: error instanceof OperatorError ? error.code : "procedure_workspace_unavailable" }, {
    status: error instanceof OperatorError ? error.status : 503,
    headers,
  });
}

export async function GET(request: Request) {
  try {
    return Response.json(await controller.get(controller.enabled ? normalizeNextRequest(request) : request), { headers });
  } catch (error) {
    return rejected(error);
  }
}

export async function POST(request: Request) {
  try {
    const effective = normalizeNextRequest(request);
    controller.admitMutation(effective);
    const body = await readAction(request, { limit: PROCEDURE_REQUEST_LIMIT });
    return Response.json(await controller.post(effective, body), { headers });
  } catch (error) {
    return rejected(error);
  }
}
