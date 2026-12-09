import { isDeepStrictEqual as equal } from 'node:util';
import { applicationForEnv } from '../application/owner.mjs';
import { CaseSourceRepository } from './source-repository.mjs';
import { createCaseReader } from './reader.mjs';
import { createLocalCaseAccess } from './local-access.mjs';
import { serviceReadQuery, validateServiceReadResult } from './service-protocol.mjs';
import { createCasePlanningController } from './case-planning-controller.mjs';
import { createCasePlanningAccess } from './case-planning-access.mjs';

const owners = process[Symbol.for('zenith.hub.cases.planning.v1')] ||= new Map();
const changed = () => { throw Object.assign(Error('case_read_scope_changed'), { code: 'case_read_scope_changed', status: 409 }); };

export async function casePlanningForEnv(env = process.env) {
  const app = await applicationForEnv(env);
  const key = JSON.stringify([app.root, app.repository.settingsId, env.ZENITH_HUB_SERVER_INSTANCE, env.ZENITH_OPERATOR_ORIGIN]);
  if (owners.has(key)) return owners.get(key);
  const sources = new CaseSourceRepository(app);
  const reader = createCaseReader({ sourceRepository: sources, ...createLocalCaseAccess({ root: app.root, env }),
    validateResult(value, { source, action }) {
      validateServiceReadResult(value, serviceReadQuery(source, action, value.request_id));
      return true;
    } });
  async function checkScope(scope) {
    const current = (await reader.scope(scope.sourceKey)).scope;
    if (!equal(current, scope)) changed();
    return current;
  }
  const port = createCasePlanningAccess({
    root: app.root,
    resolveSdk: scope => reader.runtimeSdk(scope),
    checkScope,
    async readHandling({ scope, caseId }) {
      const response = await reader.read({ sourceKey: scope.sourceKey, operation: 'case.handling.inspect', resourceId: caseId, payload: {} });
      if (!equal(response.scope, scope) || response.result?.data?.case_id !== caseId) changed();
      return response.result.data;
    },
  });
  const repo = { read: () => app.repository.applicationState({ scope: 'application' }), update: operation => sources.update(operation) };
  const controller = createCasePlanningController({ repo, readScope: source => reader.scope(source), port });
  const route = async action => {
    const result = await controller(action);
    return { scope: await checkScope(action.scope), caseId: action.caseId, caseVersion: action.caseVersion, result };
  };
  owners.set(key, route);
  return route;
}
