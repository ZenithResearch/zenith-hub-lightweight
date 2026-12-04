import {execFileSync} from 'node:child_process';

export function testPythonExecutable() {
 return execFileSync(
  process.env.ZENITH_SETUP_PYTHON||'python3.12',
  ['-I','-B','-c','import sys; assert sys.version_info[:2] == (3, 12); print(sys.executable)'],
  {encoding:'utf8'},
 ).trim();
}
