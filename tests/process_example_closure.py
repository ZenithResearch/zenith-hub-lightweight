"""Real owner integration: run with an already-qualified Process environment's Python."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"profiles/process-example"))
import manage
import workflow


class Closure(unittest.TestCase):
    def test_review_bound_closure_and_lost_ack(self):
        with tempfile.TemporaryDirectory(prefix="hub-case-closure-") as folder:
            root=Path(folder).resolve()
            workflow.main(root,"prepare")
            key=str(uuid.uuid4());manage.new_action(root,key)
            with self.assertRaisesRegex(RuntimeError,"completed request"):
                workflow.main(root,"close",key)
            result=workflow.main(root,"run",key)
            self.assertEqual(result["caseState"],"planned")
            self.assertEqual(result["output"],{"text":"HELLO HUB"})
            workflow.main(root,"review-close",key)
            file=manage.action_file(root,key)
            action=manage.read(file);action["closeReview"]["expires"]=0;manage.save(file,action)
            with self.assertRaisesRegex(RuntimeError,"expired or evidence changed"):
                workflow.main(root,"close",key)
            workflow.main(root,"review-close",key)
            action=manage.read(file);action["closeReview"]["receiptId"]="different";manage.save(file,action)
            with self.assertRaisesRegex(RuntimeError,"expired or evidence changed"):
                workflow.main(root,"close",key)
            workflow.main(root,"review-close",key)
            original=workflow.http
            def lose_ack(port,path,body=None):
                response=original(port,path,body)
                if path=="/v1/commands" and json.loads(body)["operation"]=="case.close":
                    raise RuntimeError("lost close response")
                return response
            workflow.http=lose_ack
            try:
                with self.assertRaisesRegex(RuntimeError,"lost close response"):
                    workflow.main(root,"close",key)
            finally:
                workflow.http=original
            intent=manage.read(file)["intents"]["case.close"]
            closed=workflow.main(root,"close",key)
            self.assertEqual(closed["caseState"],"closed")
            self.assertEqual(closed["caseVersion"],4)
            self.assertEqual(workflow.main(root,"close",key),closed)
            self.assertEqual(manage.read(file)["intents"]["case.close"],intent)
            self.assertEqual(workflow.main(root,"verify",key)["receiptId"],result["receiptId"])
            self.assertFalse(list(root.glob("software-*")))


if __name__=="__main__":unittest.main()
