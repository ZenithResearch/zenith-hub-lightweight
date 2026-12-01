/** Qualification is explicit and uses temporary fixtures, never the operator data root. */
import path from 'node:path';
import {access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
const candidate=path.resolve('.native-sources/matrix-verification-build/candidate.json');
await access(candidate);
const child=spawn(process.execPath,['--test','tests/matrix/verification-native.test.mjs','tests/matrix/responder-worker.test.mjs','tests/matrix/native-crypto.test.mjs','tests/matrix/peer-crypto.test.mjs','tests/matrix/device-sharing.test.mjs','tests/matrix/to-device-journal.test.mjs'],{stdio:'inherit',env:{...process.env,ZENITH_MATRIX_VERIFICATION_CANDIDATE:candidate}});
child.on('exit',code=>process.exit(code??1));
