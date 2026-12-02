// Frozen receipt-only consumer from Hub 316f625; retained for forward-compatibility checks.
export const newInboxDraft = {
    panel: "auto", mode: "create", name: "Requests", roomId: "", instanceId: "", inboxId: "",
    includeOwnMessages: false, recoveryOperationId: ""
};
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const texts = (row, fields) => fields.every(field => typeof row[field] === "string");
const reviewSoftware = (value) => value === undefined || object(value) && texts(value, ["source", "destination"]) && typeof value.reuse === "boolean" && typeof value.downloadBytes === "number" && Number.isFinite(value.downloadBytes) && value.downloadBytes >= 0 && typeof value.requiredFreeBytes === "number" && Number.isFinite(value.requiredFreeBytes) && value.requiredFreeBytes >= 0;
const requestStatus = (value) => value === undefined || object(value) && texts(value, ["request_state", "checkedAt"]) && Number.isSafeInteger(value.request_version) && (value.case_id === null || typeof value.case_id === "string");
const list = (value, check) => Array.isArray(value) && value.every(row => object(row) && check(row));
/** A saved v1 model or partial response cannot become an actionable v2 view. */
export function isRequestsModel(value) {
    if (!object(value))
        return false;
    return (value.rejections === undefined || list(value.rejections, r => texts(r, ["inboxId", "roomId", "eventId", "reason", "observedAt"])))
        && (value.encryptedPending === undefined || list(value.encryptedPending, r => texts(r, ["inboxId", "roomId", "eventId", "observedAt", "deviceId"]) && typeof r.waitingForOriginalOperator === "boolean"))
        && list(value.accounts, a => texts(a, ["instanceId", "userId", "deviceId", "label", "endpoint"]) && typeof a.canReceiveEncrypted === "boolean")
        && list(value.inboxes, i => texts(i, ["id", "label", "roomId", "roomName", "serverLabel", "instanceId", "userId", "deviceId", "state"]) && typeof i.enabled === "boolean" && typeof i.hasPending === "boolean" && (i.encryptedPendingCount === undefined || Number.isSafeInteger(i.encryptedPendingCount) && Number(i.encryptedPendingCount) >= 0) && (i.error === null || typeof i.error === "string"))
        && list(value.records, r => texts(r, ["id", "inboxId", "inboxLabel", "state", "receivedAt"]) && object(r.source) && texts(r.source, ["sender", "roomId", "uri"]) && typeof r.source.at === "number" && object(r.command) && object(r.command.payload) && texts(r.command.payload, ["summary", "details"]) && requestStatus(r.status))
        && list(value.operations, o => texts(o, ["id", "kind", "state", "instanceId", "label"]))
        && (value.legacy === null || object(value.legacy) && typeof value.legacy.required === "boolean" && typeof value.legacy.enabled === "boolean" && typeof value.legacy.recordCount === "number" && typeof value.legacy.roomName === "string")
        && (value.review === null || object(value.review) && texts(value.review, ["id", "kind", "title", "roomName", "endpoint", "userId", "deviceId", "authority", "applyLabel"]) && ["room", "enable", "migration"].includes(String(value.review.kind)) && typeof value.review.expiresAt === "number" && Number.isFinite(value.review.expiresAt) && Array.isArray(value.review.permissions) && value.review.permissions.every(v => typeof v === "string") && Array.isArray(value.review.excluded) && value.review.excluded.every(v => typeof v === "string") && reviewSoftware(value.review.software))
        && typeof value.hasMore === "boolean";
}
export function uncertainRoom(operation) {
    return operation.kind === "room" && (operation.state === "unknown" || operation.state === "applying");
}
export function operatingAccount(model, draft) {
    if (!isRequestsModel(model))
        return undefined;
    const inbox = model.inboxes.find(item => item.id === draft.inboxId);
    const id = draft.instanceId || inbox?.instanceId;
    return id ? model.accounts.find(account => account.instanceId === id) : model.accounts[0];
}
const messages = {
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
export function requestMessage(code) {
    return messages[code] || code.replaceAll("_", " ");
}
