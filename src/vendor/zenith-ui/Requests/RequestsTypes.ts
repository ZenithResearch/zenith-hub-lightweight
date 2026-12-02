export type OperatingAccount = {
  instanceId: string;
  userId: string;
  deviceId: string;
  label: string;
  endpoint: string;
  canReceiveEncrypted: boolean;
};

export type JoinedRoom = {roomId: string; name: string; encrypted: boolean};
export type RoomInbox = {
  id: string;
  label: string;
  roomId: string;
  roomName: string;
  serverLabel: string;
  instanceId: string;
  userId: string;
  deviceId: string;
  enabled: boolean;
  state: string;
  error: string | null;
  hasPending: boolean;
  encryptedPendingCount?: number;
};

export type RequestRow = {
  id: string;
  inboxId: string;
  inboxLabel: string;
  state: string;
  receivedAt: string;
  sourceChanged?: boolean;
  source: {sender: string; roomId: string; uri: string; at: number};
  command: {payload: {summary: string; details: string}};
  objectVersion?: {objectId: string; objectRevision: number};
  caseAction?: {id: string; state: string; caseId: string; obligation: string; completedSteps: number; totalSteps: number; objectVersion?: {objectId: string; objectRevision: number}};
  status?: {request_state: string; request_version: number; checkedAt: string; case_id: string | null};
};

export type IntakeReview = {
  id: string;
  kind: "room" | "enable" | "migration" | "case";
  title: string;
  roomName: string;
  endpoint: string;
  userId: string;
  deviceId: string;
  mode?: "create" | "reuse";
  inboxId?: string;
  expiresAt: number;
  permissions: string[];
  excluded: string[];
  authority: string;
  applyLabel: string;
  software?: {reuse: boolean; source: string; destination: string; downloadBytes: number; requiredFreeBytes: number};
};

export type InboxOperation = {
  id: string;
  kind: string;
  state: string;
  error?: string;
  roomId?: string;
  inboxId?: string;
  instanceId: string;
  label: string;
};

export type RejectedIntake = {inboxId: string; roomId: string; eventId: string; reason: string; observedAt: string};

export type EncryptedPendingIntake = {inboxId: string; roomId: string; eventId: string; observedAt: string; deviceId: string; waitingForOriginalOperator: boolean};

export type RequestsModel = {
  encryptedPending?: EncryptedPendingIntake[];
  rejections?: RejectedIntake[];
  accounts: OperatingAccount[];
  inboxes: RoomInbox[];
  records: RequestRow[];
  review: IntakeReview | null;
  caseReview?: IntakeReview | null;
  legacy: {required: boolean; enabled: boolean; roomName: string; recordCount: number} | null;
  operations: InboxOperation[];
  hasMore: boolean;
};

export type InboxDraft = {
  panel: "auto" | "add" | "configure";
  mode: "create" | "reuse";
  name: string;
  roomId: string;
  instanceId: string;
  inboxId: string;
  includeOwnMessages: boolean;
  recoveryOperationId: string;
};

export const newInboxDraft: InboxDraft = {
  panel: "auto", mode: "create", name: "Requests", roomId: "", instanceId: "", inboxId: "",
  includeOwnMessages: false, recoveryOperationId: ""
};

export type InboxAction =
  | {operation: "review-case"; id: string; qualification: string; acceptance: string; obligation: string}
  | {operation: "review-case-retry"; id: string}
  | {operation: "review-room"; instanceId: string; mode: "create" | "reuse"; name: string; roomId: string; encrypted: boolean; recoveryOperationId?: string}
  | {operation: "review-enable"; inboxId: string; instanceId: string; includeOwnMessages: boolean}
  | {operation: "apply-review" | "cancel-review" | "apply-case-review" | "cancel-case-review"; reviewId: string}
  | {operation: "pause" | "check"; inboxId: string}
  | {operation: "request-state"; id: string}
  | {operation: "pause-legacy" | "review-migration"};

export type RoomOptions = {instanceId: string; rooms: JoinedRoom[]; complete: boolean};


const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const texts = (row: Record<string, unknown>, fields: string[]) => fields.every(field => typeof row[field] === "string");
const reviewSoftware = (value: unknown) => value === undefined || object(value) && texts(value, ["source", "destination"]) && typeof value.reuse === "boolean" && typeof value.downloadBytes === "number" && Number.isFinite(value.downloadBytes) && value.downloadBytes >= 0 && typeof value.requiredFreeBytes === "number" && Number.isFinite(value.requiredFreeBytes) && value.requiredFreeBytes >= 0;
const caseAction = (v: unknown) => v === undefined || object(v) && texts(v,["id","state","caseId","obligation"])
 && ["applying","unknown","complete"].includes(String(v.state)) && Number.isSafeInteger(v.completedSteps) && Number(v.completedSteps) >= 0
 && Number.isSafeInteger(v.totalSteps) && Number(v.totalSteps) >= 1 && Number(v.totalSteps) <= 3 && Number(v.completedSteps) <= Number(v.totalSteps)
 && (v.state === "complete" ? Number(v.completedSteps) === Number(v.totalSteps) && object(v.objectVersion) && texts(v.objectVersion,["objectId"]) && v.objectVersion.objectRevision === 1 : v.objectVersion === undefined);
const requestStatus = (value: unknown) => value === undefined || object(value) && texts(value, ["request_state", "checkedAt"]) && Number.isSafeInteger(value.request_version) && (value.case_id === null || typeof value.case_id === "string");
const list = (value: unknown, check: (row: Record<string, unknown>) => boolean) => Array.isArray(value) && value.every(row => object(row) && check(row));
/** A saved v1 model or partial response cannot become an actionable v2 view. */
export function isRequestsModel(value: unknown): value is RequestsModel {
  if (!object(value)) return false;
  return (value.rejections === undefined || list(value.rejections, r => texts(r, ["inboxId", "roomId", "eventId", "reason", "observedAt"])))
    && (value.encryptedPending === undefined || list(value.encryptedPending, r => texts(r, ["inboxId", "roomId", "eventId", "observedAt", "deviceId"]) && typeof r.waitingForOriginalOperator === "boolean"))
    && list(value.accounts, a => texts(a, ["instanceId", "userId", "deviceId", "label", "endpoint"]) && typeof a.canReceiveEncrypted === "boolean")
    && list(value.inboxes, i => texts(i, ["id", "label", "roomId", "roomName", "serverLabel", "instanceId", "userId", "deviceId", "state"]) && typeof i.enabled === "boolean" && typeof i.hasPending === "boolean" && (i.encryptedPendingCount === undefined || Number.isSafeInteger(i.encryptedPendingCount) && Number(i.encryptedPendingCount) >= 0) && (i.error === null || typeof i.error === "string"))
    && list(value.records, r => texts(r, ["id", "inboxId", "inboxLabel", "state", "receivedAt"]) && object(r.source) && texts(r.source, ["sender", "roomId", "uri"]) && typeof r.source.at === "number" && object(r.command) && object(r.command.payload) && texts(r.command.payload, ["summary", "details"]) && requestStatus(r.status) && caseAction(r.caseAction))
    && list(value.operations, o => texts(o, ["id", "kind", "state", "instanceId", "label"]))
    && (value.legacy === null || object(value.legacy) && typeof value.legacy.required === "boolean" && typeof value.legacy.enabled === "boolean" && typeof value.legacy.recordCount === "number" && typeof value.legacy.roomName === "string")
    && (value.review === null || object(value.review) && texts(value.review, ["id", "kind", "title", "roomName", "endpoint", "userId", "deviceId", "authority", "applyLabel"]) && ["room", "enable", "migration"].includes(String(value.review.kind)) && typeof value.review.expiresAt === "number" && Number.isFinite(value.review.expiresAt) && Array.isArray(value.review.permissions) && value.review.permissions.every(v => typeof v === "string") && Array.isArray(value.review.excluded) && value.review.excluded.every(v => typeof v === "string") && reviewSoftware(value.review.software))
    && (value.caseReview === undefined || value.caseReview === null || object(value.caseReview) && value.caseReview.kind === "case" && texts(value.caseReview,["id","title","roomName","endpoint","userId","deviceId","authority","applyLabel"]) && typeof value.caseReview.expiresAt === "number" && Number.isFinite(value.caseReview.expiresAt) && Array.isArray(value.caseReview.permissions) && value.caseReview.permissions.every(v=>typeof v === "string") && Array.isArray(value.caseReview.excluded) && value.caseReview.excluded.every(v=>typeof v === "string"))
    && typeof value.hasMore === "boolean";
}

export function uncertainRoom(operation: InboxOperation) {
  return operation.kind === "room" && (operation.state === "unknown" || operation.state === "applying");
}

export function operatingAccount(model: RequestsModel, draft: InboxDraft) {
  if (!isRequestsModel(model)) return undefined;
  const inbox = model.inboxes.find(item => item.id === draft.inboxId);
  const id = draft.instanceId || inbox?.instanceId;
  return id ? model.accounts.find(account => account.instanceId === id) : model.accounts[0];
}

const messages: Record<string, string> = {
  intake_case_evidence_required: "Enter the qualification, acceptance decision and Case obligation before reviewing.",
  intake_case_not_convertible: "This Request cannot be converted in its current Service state. Check its current state.",
  intake_case_recovery_required: "A conversion is already retained. Review the original conversion to reconcile its outcome.",
  intake_case_binding_changed: "The Service receiver changed. The retained conversion cannot be applied to another identity.",
  intake_case_outcome_unknown: "The conversion outcome is uncertain. Review the original conversion; do not create another Case.",
  intake_case_review_expired: "This Case review expired. Review the original conversion again.",
  matrix_account_timed_out: "The homeserver did not answer the account check in time. Your saved sign-in is retained. Try the review again once the server is responding.",
  intake_busy: "Another intake update is finishing. Refresh status before trying again.",
  intake_review_implementation_changed: "The Hub was updated after this review. Review your choices again.",
  intake_enable_incomplete: "Receiving setup was interrupted. Pause this inbox and review receiving again.",
  intake_encrypted_session_unsupported: "Encrypted receiving needs a Hub-owned Matrix device. Sign in to Matrix with your password on this Hub.",
  intake_waiting_for_room_key: "Waiting for this room’s encryption key. Verify the Hub device and share the room key in Matrix.",
  intake_room_creation_uncertain: "The room creation outcome is unknown. Use the retained operation to recover a known joined room.",
  intake_review_expired: "This review expired or was replaced. Review your choices again.",
  intake_review_changed: "The reviewed setup changed. Review the current choices again.",
  intake_pending_requires_original_operator: "Pending requests need the original operating account and device.",
  intake_account_changed: "The operating account or device changed. Pause this inbox and review the account before resuming.",
  intake_policy_reconciliation_required: "The receiver policy differs from the saved setup. Pause this inbox and review receiving again.",
  intake_message_too_large: "A message exceeded the Service limit of 16,384 characters and was not admitted.",
  intake_request_not_found: "Current Service state is unavailable for this receipt.",
  intake_unavailable: "The Hub could not read the current Requests state.",
  request_room_already_bound: "This room already has an inbox. Select it in the inbox list."
};
export function requestMessage(code: string) {
  return messages[code] || code.replaceAll("_", " ");
}
