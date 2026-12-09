# Recipient-based dispatch clarification

User clarification, 2 December 2026. This applies to the implementation goal and
supersedes human-specific graph/dispatch assumptions in the preceding plans.

The shared normalized parent is **zn:Entity**: both zn:Person and zn:Agent inherit
from it. A graph assignment targets an Entity or a role that resolves to an
Entity. It does not require a Person-specific node or review implementation.

## SOP-owned assignment and routing

- Retain the exact SOP/knowledge-base/directory revision that supplies recipient,
  role, destination, instructions and expected response/evidence schema.
- Matrix is a first-class dispatch transport. A destination can be a room used by
  people, agents or both. Local subagent execution is another adapter, not the
  universal meaning of a Case-plan step.
- A retained dispatch intent binds Case/plan/node, recipient Entity, route source
  revision, transport, allowed destination and stable delivery/correlation IDs.
  Tokens and local runner bindings remain private implementation references.
- Delivery, acknowledgement, task completion and review acceptance are distinct.
  Matrix send success or an arbitrary reply never establishes task completion.
  Validate response schema, sender-to-Entity mapping, exact task/plan correlation
  and required authority/evidence. Unknown delivery recovers the original intent.
- A route/destination change is evaluated against the approved SOP/release scope;
  it cannot silently widen recipients, disclose artifacts or replace instructions.

## Review is a role and evidence requirement

Graph nodes use generic task/review/milestone kinds. Review requirements and the
permitted reviewing Entity/role come from the SOP and applicable policy. There is
no hard-coded human milestone or Person-only reviewer in the graph framework.
A particular operator/organization policy can require a person for a particular
decision without imposing that rule on every task or Matrix recipient.

The existing generated-plan operator-approval boundary remains a policy decision
at release; this clarification changes the recipient/transport abstraction and
does not grant native write authority to Matrix senders. Ontological assignment,
Matrix identity and verified operation authority remain distinct.

## Additional acceptance cases

- R5-09: the same task/review contract can target a Person or Agent through Entity
  references, with SOP-owned Matrix routing and no separate human-only node kind.
- R5-10: exact Matrix dispatch retries retain one transaction/correlation identity;
  wrong sender/task/plan, unrelated replies, mere send ACK and unauthorized routing
  changes cannot complete or approve work.

The earlier design-review fingerprints describe their original baseline. This
user-requested correction is an explicit subsequent amendment, not a retroactive
claim that the new transport contracts have already been implemented or tested.
