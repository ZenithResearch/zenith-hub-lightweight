"""Generate owner-validated read DTOs in temporary stores, without any dispatch.

Usage: <venv>/bin/python this.py <Service checkout> <Runtime checkout> <output>
"""
import json,sys
from pathlib import Path
service,runtime=Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve()
sys.path[:0]=[str(service/'src'),str(service/'tests'),str(runtime/'src')]
from test_execution_maps import ExecutionMapTests
from service_management.queries_v2 import ScopedReadVerifier,ReadScope,register_namespace
from service_management.guarded_reads import OPERATIONS
from service_management.read_client import ReadClient

fixture=ExecutionMapTests();fixture.setUp()
try:
 content,release=fixture.prepare();published=fixture.publish(content)
 register_namespace(fixture.store,'requests','request-')
 admitted=ReadScope('overlay-fixture-reader',('requests',),False,OPERATIONS,frozenset(),fixture.metadata.store_id,fixture.metadata.dataset_epoch)
 fixture.service.read_verifier=ScopedReadVerifier(fixture.receiver,lambda actor,action,now:admitted)
 scope={'workspaceId':'synthetic-overlay-fixture','sourceKey':'local-intake','storeId':fixture.metadata.store_id,'datasetEpoch':fixture.metadata.dataset_epoch,
  'viewerId':'overlay-fixture-reader','authorityEpoch':'synthetic-authority-one'}
 def query(operation,payload):
  value={'schema':'service.query.v2','request_id':'overlay-fixture-read','operation':operation,'expected_store':{'store_id':fixture.metadata.store_id,'dataset_epoch':fixture.metadata.dataset_epoch},
   'resource':{'kind':'Case','id':'case-1'},'payload':payload}
  result=ReadClient(lambda path,body,evidence:fixture.service.query_v2(body,evidence)).query(value)
  return {'schema':'zenith.hub-cases-observation.v1','scope':scope,'operation':operation,'result':result}
 observation=query('case.execution-map.inspect',{'map_ref':published['artifact_ref']})
 record=observation['result']['data']['document']['record']
 refs=[record['plan_ref'],record['content_ref'],record['manifest_ref'],record['runtime_graph_ref']]
 result={'provenance':{'kind':'synthetic-disposable-owner-fixture','native_production_authority_qualified':False,
  'runtime_graph':'explicit synthetic authenticated owner port; no live service','runtime_dispatch':False,'matrix_dispatch':False},
  'scope':scope,'observations':{'handling':query('case.handling.inspect',{}),'plan':query('case.plan.inspect',{'plan_id':'plan-one'}),
   'maps':query('case.execution-map.list',{'plan_ref':record['plan_ref'],'limit':25,'cursor':None}),
   'map':observation,'release':query('case.release.inspect',{'release_id':'release-one'})},
  'objects':[{'ref':ref,'observation':query('case.object.read',{'ref':ref})} for ref in refs]}
 assert not fixture.runtime.owner_sent and not fixture.runtime.sent
 Path(sys.argv[3]).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
finally:fixture.doCleanups()
