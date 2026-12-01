"""Authority-port tests use a fake domain service; no installed software or network."""
import base64
import hashlib
import hmac
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

REPO=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location("intake_bridge",REPO/"profiles/request-intake/bridge.py")
bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)

class Forbidden(Exception):
    pass

class FakeService:
    def __init__(self, storage, verifier):
        self.verifier=verifier
    def execute(self, raw):
        value=json.loads(raw)
        action=types.SimpleNamespace(operation=value["operation"],resource=types.SimpleNamespace(**value["resource"]),digest=hashlib.sha256(raw).hexdigest())
        verified=self.verifier.verify(action,None,time.time())
        return {"subject":verified.subject,"mode":verified.mode}
    query=execute

class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name).resolve()
        (self.root/"receiver.key").write_bytes(b"1"*64);(self.root/"receiver.key").chmod(0o600)
        self.policy={"schema":"zenith.hub-local-receiver-policy.v1","receiverId":"fixture","binding":"fixture-binding","allowCreate":True,"allowRead":True}
        (self.root/"receiver-policy.json").write_text(json.dumps(self.policy));(self.root/"receiver-policy.json").chmod(0o600)
        self.modules={
            "service_management.application":types.SimpleNamespace(Service=FakeService),
            "service_management.authority":types.SimpleNamespace(AUDIENCE="service-management",VerifiedCall=lambda subject,audience,digest,expiry,mode:types.SimpleNamespace(subject=subject,mode=mode)),
            "service_management.sqlite_store":types.SimpleNamespace(SQLiteUnitOfWork=lambda path:None),
            "service_management.errors":types.SimpleNamespace(ServiceError=Forbidden)
        }
    def tearDown(self):
        self.temp.cleanup()
    def envelope(self,operation="request.create",resource="matrix-fixture-one",expiry=None,scope_operation=None):
        action=json.dumps({"operation":operation,"resource":{"kind":"ServiceRequest","id":resource}}).encode()
        proof=json.dumps({"action":base64.b64encode(action).decode(),"expiresAt":expiry if expiry is not None else time.time()+30,
                          "policySha256":hashlib.sha256((self.root/"receiver-policy.json").read_bytes()).hexdigest(),"scope":{"receiverId":"fixture","operation":scope_operation or operation,"resourceId":resource}}).encode()
        return {"proof":base64.b64encode(proof).decode(),"mac":hmac.new(b"1"*64,proof,hashlib.sha256).hexdigest()}
    def run_bridge(self,value):
        with patch.dict(sys.modules,self.modules):
            return bridge.run(self.root,value)
    def test_exact_local_intent_is_verified_and_matrix_sender_is_not_the_subject(self):
        result=self.run_bridge(self.envelope())
        self.assertEqual(result["result"]["subject"],"hub-matrix-fixture")
        self.assertEqual(result["result"]["mode"],"verified_call")
    def test_tamper_expiry_other_aggregate_and_broader_operations_are_denied(self):
        bad=self.envelope();bad["mac"]="0"*64
        with self.assertRaises(ValueError):self.run_bridge(bad)
        for envelope in [self.envelope(expiry=time.time()-1),self.envelope(expiry=time.time()+3600),
                         self.envelope(resource="matrix-another-one"),self.envelope(operation="request.accept"),
                         self.envelope(scope_operation="request.execution")]:
            with self.assertRaises(Forbidden):self.run_bridge(envelope)
    def test_permission_revocation_invalidates_an_already_signed_unexpired_proof(self):
        envelope=self.envelope()
        self.policy["allowCreate"]=False
        (self.root/"receiver-policy.json").write_text(json.dumps(self.policy))
        with self.assertRaises(Forbidden):self.run_bridge(envelope)
    def test_private_credential_permissions_are_enforced(self):
        (self.root/"receiver.key").chmod(0o644)
        with self.assertRaises(ValueError):self.run_bridge(self.envelope())

if __name__=="__main__":
    unittest.main()
