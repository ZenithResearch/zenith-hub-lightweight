import {admitCaseReadRequest} from '@/lib/cases/controller.mjs';
import {normalizeNextRequest, readAction} from '@/lib/operator-http.mjs';
import {responseSchemaSetup} from '@/lib/service-setup/response-schemas.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};

async function action(request: Request) {
  try {
    const admitted = normalizeNextRequest(request);
    admitCaseReadRequest(admitted);
    const write = request.method === 'POST';
    if (write && (request.headers.get('origin') !== new URL(admitted.url).origin
      || request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')) {
      return Response.json({error: 'response_schema_wrong_origin'}, {status: 403, headers});
    }
    const body = write ? await readAction(request, {limit: 6 * 128 * 1024 + 4096}) : {operation: 'status'};
    return Response.json(await responseSchemaSetup(body), {headers});
  } catch (failure) {
    const {code, status} = (failure || {}) as {code?: string; status?: number};
    if (status === 403) return Response.json({error: 'response_schema_wrong_origin'}, {status, headers});
    if (typeof code === 'string' && (code.startsWith('response_schema_') || code.startsWith('invalid_response_schema_'))) {
      return Response.json({error: code}, {status: status ?? 503, headers});
    }
    return Response.json({error: 'response_schema_setup_unavailable'}, {status: 503, headers});
  }
}

export {action as GET, action as POST};
