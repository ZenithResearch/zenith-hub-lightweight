"""Regenerate a disposable fixture with the selected Service owner's test helpers.

Usage: <owner-venv>/bin/python tests/cases/generate-handling-graph-fixture.py \
       <service-owner-checkout> <output-json>

All databases, semantic objects and authorities are temporary. This script uses
no network, live binding, production grants, dispatch or executable installation.
"""
import sys,json
from pathlib import Path
owner=Path(sys.argv[1]).resolve()
sys.path[:0]=[str(owner/'src'),str(owner/'tests')]
from test_guarded_service import GuardedTests,ENTITY
from service_management.semantic_profile import DIRECTORY_SCHEMA,SOURCE_SCHEMA
from service_management.queries_v2 import ScopedReadVerifier,ReadScope,register_namespace
from service_management.guarded_reads import OPERATIONS
from service_management.read_client import ReadClient
from service_management.contracts import canonical
from service_management.guarded_storage import artifact_scope

fixture=GuardedTests();fixture.setUp()
try:
 original=fixture.proposal()
 content=fixture.store.transact(lambda tx:fixture.repo.read_ref(tx._connection,original)['record'])
 person={'iri':'urn:example:recipient:designer','type':'zn:Person'}
 directory={'directory_id':'fixture-directory','source_refs':content['source_refs'],'entities':[person,ENTITY],
  'roles':[{'role_id':'designer','entities':[person]},{'role_id':'reviewer','entities':[ENTITY]}],
  'routes':[{'route_id':'design-room','transport':'matrix','recipient':person,'role_id':'designer','destination':'!synthetic-design:example.test',
   'response_schema':{'id':SOURCE_SCHEMA,'sha256':fixture.repo.profile.schema_hashes[SOURCE_SCHEMA]}}]}
 directory_ref=fixture.store.transact(lambda tx:fixture.repo.publish_artifact(tx._connection,directory,artifact_id='fixture-directory',content_schema=DIRECTORY_SCHEMA,observed_at='2030-01-01T00:00:00+00:00'))
 fixture.store.transact(lambda tx:artifact_scope(tx._connection,directory_ref,'case-1'))
 requirement={'requirement_id':'quality','description':'Review the retained plan before release','reviewer_entities':[ENTITY],
  'role_source_ref':directory_ref,'evidence_schema':{'id':SOURCE_SCHEMA,'sha256':fixture.repo.profile.schema_hashes[SOURCE_SCHEMA]},'max_age_seconds':600,'node_ids':['review']}
 def node(key,kind='task',responsibility=None):
  return {'id':key,'label':'Declared '+key,'kind':kind,'instructions':'Complete retained instructions for '+key,'content_refs':[],
   'responsibility':responsibility,'evidence_requirements':['Exact retained evidence'],'review_requirement_ids':['quality'] if kind=='review' else []}
 designer={'entity':person,'role_id':'designer','source_ref':directory_ref,'route':{'source_ref':directory_ref,'route_id':'design-room','transport':'matrix'}}
 reviewer={'entity':ENTITY,'role_id':'reviewer','source_ref':directory_ref,'route':None}
 content['review_requirements']=[requirement]
 content['handling_graph']={'nodes':[node('design',responsibility=designer),node('review','review',reviewer),node('reply','milestone')],
  'edges':[{'id':'review-design','from':'review','to':'design','kind':'depends_on'},{'id':'reply-review','from':'reply','to':'review','kind':'depends_on'},
   {'id':'design-reply-reference','from':'design','to':'reply','kind':'references'}]}
 proposal=fixture.execute('case.plan.proposal.publish',{'request_version':4,'content':content})['artifact_ref']
 review=fixture.execute('case.review.record',{'review_id':'fixture-release-review','request_version':4,'policy_ref':fixture.policy,'purpose':'plan','proposal_ref':proposal,
  'resolution':None,'requirement_id':'quality','outcome':'accepted','evidence_refs':content['source_refs'],'valid_until':fixture.common()['valid_until']})['review_ref']
 release=fixture.execute('case.plan.approve-and-release',{**fixture.common(),'review_refs':[review],'release_id':'release-one','plan_id':'plan-one',
  'proposal_ref':proposal,'runtime_store':fixture.runtime.expected_store,'expected_previous_plan':None})
 register_namespace(fixture.store,'requests','request-')
 scope=ReadScope('guarded-reader',('requests',),False,OPERATIONS,frozenset(),fixture.metadata.store_id,fixture.metadata.dataset_epoch)
 fixture.service.read_verifier=ScopedReadVerifier(fixture.receiver,lambda actor,action,now:scope)
 view_scope={'workspaceId':'synthetic-graph-fixture','sourceKey':'local-intake','storeId':fixture.metadata.store_id,'datasetEpoch':fixture.metadata.dataset_epoch,
  'viewerId':'guarded-reader','authorityEpoch':'fixture-authority-one'}
 def query(operation,payload):
  value={'schema':'service.query.v2','request_id':'fixture-read','operation':operation,'expected_store':{'store_id':fixture.metadata.store_id,'dataset_epoch':fixture.metadata.dataset_epoch},
   'resource':{'kind':'Case','id':'case-1'},'payload':payload}
  result=ReadClient(lambda path,body,evidence:fixture.service.query_v2(body,evidence)).query(value)
  return {'schema':'zenith.hub-cases-observation.v1','scope':view_scope,'operation':operation,'result':result}
 observations={'handling':query('case.handling.inspect',{}),'plan':query('case.plan.inspect',{'plan_id':'plan-one'}),'object':query('case.object.read',{'ref':release['plan_ref']})}
 result={'provenance':{'kind':'synthetic-disposable-owner-fixture','producer':'Service ReadClient + guarded repository validation','source':'hub-service-guarded-work owner candidate',
  'note':'Generated with native owner APIs, exact retained semantic objects, and explicit disposable test authority. No Matrix or Runtime dispatch. Plan-release review evidence is not node fulfillment evidence.'},
  'scope':view_scope,'observations':observations}
 Path(sys.argv[2]).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
finally:fixture.doCleanups()
