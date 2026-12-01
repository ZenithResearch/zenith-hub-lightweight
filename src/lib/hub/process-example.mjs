import {execFile} from 'node:child_process';
import path from 'node:path';
import {promisify} from 'node:util';
import {serviceMonitor} from './monitoring.mjs';
import {setupRoot,applicationForEnv} from '../application/owner.mjs';

const execute = promisify(execFile);

export async function localProcessExample(env, operation, key) {
  const root = path.join(setupRoot(env), 'local-process-example');
  const args = ['-I', '-B', path.resolve('profiles/process-example/manage.py'), root, operation];
  if (key) args.push(key);
  try {
    const run = async () => {
      const {stdout} = await execute(env.ZENITH_SETUP_PYTHON || env.ZENITH_PROCESS_PYTHON || 'python3.12', args, {
        timeout: 360000, maxBuffer: 4 * 1024 * 1024,
        env: {PATH:env.PATH, HOME:env.HOME, LANG:'en_US.UTF-8', PIP_CONFIG_FILE:'/dev/null',
              ...(env.ZENITH_PROCESS_EXISTING_ROOTS ? {ZENITH_PROCESS_EXISTING_ROOTS:env.ZENITH_PROCESS_EXISTING_ROOTS} : {}),
              ...(env.ZENITH_PROCESS_BUNDLE ? {ZENITH_PROCESS_BUNDLE:env.ZENITH_PROCESS_BUNDLE} : {})}
      });
      return JSON.parse(stdout);
    };
    if (operation === 'verify') return await serviceMonitor(env,'Local process example')('Verify Case, Frank effect and Runtime receipt',run);
    return await run();
  } catch (error) {
    const message = error.code === 'ENOENT' ? 'Run Hub with npm run setup to select Python 3.12.' :
      error.stderr?.trim().split('\n').at(-1)?.slice(0,400) || 'The local example operation was interrupted. Reopen its retained action.';
    throw Object.assign(Error(message), {code:message, status:409});
  }
}

/** Existing code must be reused or explicitly resolved, never hidden by another local install. */
export async function guardProcessInstall(env,componentId,mode,discover=()=>localProcessExample(env,'discover'),readIntake=async()=>{if(env.ZENITH_HUB_APPLICATION_DB!=='1')return null;const read=await(await applicationForEnv(env)).repository.applicationState({scope:'application'});return read.state.documents.find(d=>d.key.startsWith('requests:receiver-v2:')&&d.value.software)?.value||read.state.documents.find(d=>d.key==='requests:receiver')?.value||null;}) {
  if(mode!=='install'||!['service-management','process-runtime','frank'].includes(componentId))return;
  if(componentId==='service-management'&&(await readIntake())?.software)throw Object.assign(Error('Service Management already has a retained Request intake software binding. Review it in Settings → Request intake before installing another copy.'),{status:409,code:'existing_process_reuse_required'});
  const evidence=await discover();
  if(evidence.errors?.length)throw Object.assign(Error('Existing Process installation could not be inspected. Resolve it before installing another copy; open Work → Local requests.'),{status:409,code:'existing_process_inspection_unknown'});
  if(evidence.candidates?.some(c=>c.components?.[componentId]))throw Object.assign(Error('Existing '+componentId+' software is available. Open Work → Local requests to review reuse; another copy was not installed.'),{status:409,code:'existing_process_reuse_required'});
}
