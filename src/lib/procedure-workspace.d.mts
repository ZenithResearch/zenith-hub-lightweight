type ProcedureWorkspaceRequest = { url: string; headers: Headers };

export const PROCEDURE_REQUEST_LIMIT: number;
export function createProcedureWorkspace(): {
  enabled: boolean;
  admitMutation(request: ProcedureWorkspaceRequest): void;
  get(request: ProcedureWorkspaceRequest): Promise<unknown>;
  post(request: ProcedureWorkspaceRequest, body: unknown): Promise<unknown>;
};
