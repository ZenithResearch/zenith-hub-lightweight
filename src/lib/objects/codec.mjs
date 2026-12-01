import {awaitCodec} from './codec-protocol.mjs';
import {Worker} from 'node:worker_threads';
import path from 'node:path';
import {reject} from './registry.mjs';
let active = 0;
export async function processDataset(operation, input, registry) {
  if (active >= 2) reject('object_store_busy', 409);
  active++;
  try {
    const worker = new Worker(path.join(process.cwd(), 'src/lib/objects/codec-worker.mjs'), {
      execArgv: [], workerData: {operation, ...input, documents: registry?.documents || {}},
      resourceLimits: {maxOldGenerationSizeMb: 128, stackSizeMb: 4},
    });
    return await awaitCodec(worker);
  } catch(error) {reject(error.code||'jsonld_processing_failed',error.status||422);}
  finally {active--;}
}
