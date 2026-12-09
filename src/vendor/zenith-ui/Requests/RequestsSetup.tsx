"use client";
import {useEffect, useRef} from "react";
import {HubNavigationLink, type HubNavigate} from "../MainHub/HubNavigation.tsx";
import {newInboxDraft, operatingAccount, requestMessage, uncertainRoom} from "./RequestsTypes.ts";
import type {InboxAction, InboxDraft, IntakeReview, OperatingAccount, RequestsModel, RoomOptions} from "./RequestsTypes.ts";

type Props = {
  model: RequestsModel;
  draft: InboxDraft;
  options: RoomOptions | null;
  busy: boolean;
  openReviewId: string;
  onOpenReview: (id: string) => void;
  onDraft: (draft: InboxDraft) => void;
  onLoadRooms: () => void;
  onAction: (action: InboxAction) => void;
  onNavigate?: HubNavigate;
};

function AccountField({accounts, account, locked, onAccount}: {
  accounts: OperatingAccount[]; account?: OperatingAccount; locked: boolean; onAccount: (id: string) => void;
}) {
  return <>
    <label>Operating account
      <select value={account?.instanceId || ""} disabled={locked} onChange={event => onAccount(event.target.value)}>
        {!account && <option value="">Choose an account</option>}
        {accounts.map(a => <option key={a.instanceId} value={a.instanceId}>{a.userId} · {a.label} · {a.deviceId}</option>)}
      </select>
    </label>
    {account && <p className="zn-requests__meta">{account.endpoint} · Device {account.deviceId}</p>}
  </>;
}

export function IntakeReviewPanel({review, busy, onAction}: {review: IntakeReview; busy: boolean; onAction: Props["onAction"]}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {heading.current?.focus();}, [review.id]);
  const software = review.software;
  return <section className="zn-requests__panel" aria-label="Review before applying">
    <h2 ref={heading} tabIndex={-1}>{review.title}</h2>
    <dl><dt>Room</dt><dd>{review.roomName}</dd><dt>Homeserver</dt><dd>{review.endpoint}</dd>
      <dt>Operating account</dt><dd>{review.userId}</dd><dt>Device</dt><dd>{review.deviceId}</dd></dl>
    <p>{review.authority}</p>
    <h3>Allowed by this review</h3><ul>{review.permissions.map(item => <li key={item}>{item}</li>)}</ul>
    {review.excluded.length > 0 && <><h3>Excluded</h3><ul>{review.excluded.map(item => <li key={item}>{item}</li>)}</ul></>}
    {review.kind === "room" && <p>Applying adds this room as a local inbox. Receiving stays off until you review and enable it.</p>}
    {review.kind === "migration" && <p>The saved cursor and receipts are preserved. Review receiving separately to enable this inbox.</p>}
    {software && <><h3>Service Management</h3><dl>
      <dt>Software</dt><dd>{software.reuse ? "Reuse verified installation" : "Install Service Management"}</dd>
      <dt>Source</dt><dd>{software.source}</dd><dt>Download</dt><dd>{software.downloadBytes.toLocaleString()} bytes</dd>
      <dt>Free space required</dt><dd>{software.requiredFreeBytes.toLocaleString()} bytes</dd>
      <dt>Destination</dt><dd>{software.destination}</dd>
    </dl><p>Runtime, Frank, and Hermes are optional.</p></>}
    <div className="zn-requests__actions"><button className="zn-requests__primary" type="button"
      disabled={busy || review.expiresAt <= Date.now() || (review.kind === "enable" && !software)}
      onClick={() => onAction({operation: review.kind === "case" ? "apply-case-review" : "apply-review", reviewId: review.id})}>{review.applyLabel}</button>
      <button type="button" disabled={busy} onClick={() => onAction({operation: review.kind === "case" ? "cancel-case-review" : "cancel-review", reviewId: review.id})}>Cancel review</button></div>
  </section>;
}

function RoomForm(p: Props) {
  const {draft, model, onDraft} = p;
  const account = operatingAccount(model, draft);
  const recovery = model.operations.find(op => op.id === draft.recoveryOperationId && uncertainRoom(op));
  const unresolved = model.operations.some(op => uncertainRoom(op) && op.instanceId === account?.instanceId);
  const isRecovery = Boolean(draft.recoveryOperationId);
  const options = p.options?.instanceId === account?.instanceId ? p.options : null;
  const joined = (options?.rooms || []).filter(room => !model.inboxes.some(inbox => inbox.roomId === room.roomId)
    && (!recovery?.roomId || room.roomId === recovery.roomId));
  const room = joined.find(room => room.roomId === draft.roomId);
  const create = draft.mode === "create";
  const unsupported = account?.canReceiveEncrypted === false && (create || room?.encrypted);
  const validRecovery = !isRecovery || (recovery && recovery.instanceId === account?.instanceId && !create);
  const canReview = account && draft.name.trim() && validRecovery && (!unresolved || isRecovery) && !(create && unsupported) && (create || room);
  function reviewRoom() {
    if (!canReview || !account) return;
    p.onAction({operation: "review-room", instanceId: account.instanceId, mode: draft.mode, name: draft.name.trim(),
      roomId: create ? "" : draft.roomId, encrypted: create || Boolean(room?.encrypted),
      ...(recovery ? {recoveryOperationId: recovery.id} : {})});
  }
  return <section className="zn-requests__panel" aria-label="Add inbox">
    <h2>{isRecovery ? "Recover a room" : "Add an inbox"}</h2>
    <fieldset disabled={p.busy}>
      <AccountField accounts={model.accounts} account={account} locked={isRecovery}
        onAccount={instanceId => onDraft({...draft, instanceId, roomId: ""})}/>
      {isRecovery ? <p>Choose the exact joined room for the retained operation. Check its room ID in Matrix.</p> :
        <fieldset className="zn-requests__choices"><legend>Room</legend>
          {(["create", "reuse"] as const).map(mode => <label key={mode}>
            <input type="radio" name="requests-room-mode" checked={draft.mode === mode}
              onChange={() => onDraft({...draft, mode, roomId: "", name: "Requests"})}/>
            {mode === "create" ? "Create a Requests room" : "Use an existing room"}</label>)}
        </fieldset>}
      {create ? <p>The new Matrix room will be private, invite-only, and encrypted.</p> :
        <><label>Joined room<select value={room?.roomId || ""} disabled={!account || !options}
          onChange={event => {
            const chosen = joined.find(item => item.roomId === event.target.value);
            onDraft({...draft, instanceId: account?.instanceId || "", roomId: chosen?.roomId || "", name: recovery?.label || (chosen?.name || chosen?.roomId || "Requests").slice(0, 120)});
          }}>
          <option value="">Choose a joined room</option>
          {joined.map(r => <option key={r.roomId} value={r.roomId}>{r.name} · {r.roomId}{r.encrypted ? " · encrypted" : ""}</option>)}
        </select></label>
          {options && !options.complete && <p>Some rooms could not be inspected. Only verified joined rooms are shown.</p>}
          {options && joined.length === 0 && <p>No eligible joined rooms were found for this account.</p>}
          <button type="button" disabled={!account} onClick={p.onLoadRooms}>Refresh joined rooms</button></>}
      <label>{create ? "Room name" : "Inbox name"}<input type="text" maxLength={120} value={draft.name}
        onChange={event => onDraft({...draft, name: event.target.value})}/></label>
      {unsupported && <p>{requestMessage("intake_encrypted_session_unsupported")} <HubNavigationLink href="/settings?component=matrix" onNavigate={p.onNavigate}>Matrix settings</HubNavigationLink></p>}
      {isRecovery && !validRecovery && <p>This recovery is no longer available. Close this form and inspect the retained operations.</p>}
      {unresolved && !isRecovery && <p>Recover the previous room operation for this account before adding another inbox.</p>}
      <div className="zn-requests__actions"><button type="button" className="zn-requests__primary" disabled={!canReview} onClick={reviewRoom}>
        {create ? "Review room creation" : "Review room reuse"}</button>
        {(model.inboxes.length > 0 || isRecovery) && <button type="button" onClick={() => onDraft({...newInboxDraft})}>Close</button>}</div>
    </fieldset>
  </section>;
}

export function RequestsSetup(p: Props) {
  const {model, draft, onDraft, onAction} = p;
  const heading = useRef<HTMLHeadingElement>(null);
  const inbox = model.inboxes.find(item => item.id === draft.inboxId);
  const account = operatingAccount(model, draft);
  const review = model.review;
  const attempted = review && model.operations.some(op => op.id === review.id);
  const reviewActive = Boolean(review && !attempted);
  const legacy = model.legacy?.required ? model.legacy : null;
  const configure = draft.panel === "configure" && inbox && !inbox.enabled;
  const add = draft.panel === "add" || (!configure && model.inboxes.length === 0);
  useEffect(() => {
    if (draft.panel !== "auto" && !reviewActive) heading.current?.focus();
  }, [draft.panel, draft.inboxId, draft.recoveryOperationId, reviewActive]);
  return <div className="zn-requests__setup">
    {model.inboxes.length > 0 && <section className="zn-requests__panel">
      <div className="zn-requests__heading"><h2>Inboxes</h2>
        {!add && !reviewActive && !legacy && <button type="button" disabled={p.busy}
          onClick={() => onDraft({...newInboxDraft, panel: "add"})}>Add inbox</button>}</div>
      <ul className="zn-requests__rooms">{model.inboxes.map(item => <li key={item.id}>
        <div><h3>{item.label}</h3><p>{item.roomName} · {item.serverLabel}</p><p className="zn-requests__meta">{item.roomId}</p>
          <p><strong>{item.enabled ? item.state === "attention" ? "Needs attention" : "Receiving" : item.userId ? "Paused" : "Receiving off"}</strong>
            {item.userId && <> · {item.userId} · Device {item.deviceId}</>}</p>
          {item.hasPending && <p>Service admission pending</p>}
          {!!item.encryptedPendingCount && <p>{item.encryptedPendingCount} waiting for encryption keys</p>}
          {item.error && <p>{requestMessage(item.error)}</p>}</div>
        <button type="button" disabled={p.busy || reviewActive} onClick={() => item.enabled ? onAction({operation: "pause", inboxId: item.id}) :
          onDraft({...newInboxDraft, panel: "configure", inboxId: item.id, instanceId: item.instanceId})}>
          {item.enabled ? "Pause" : item.userId ? "Resume" : "Configure"}</button>
      </li>)}</ul>
    </section>}
    {model.operations.filter(uncertainRoom).map(op => <section className="zn-requests__panel" key={op.id}>
      <h2>Unknown room outcome</h2><p>{op.label} · {model.accounts.find(a => a.instanceId === op.instanceId)?.userId || op.instanceId}</p>
      <p>The Hub retained this operation. It will not retry room creation automatically.</p>
      <dl><dt>Operation</dt><dd>{op.id}</dd>{op.roomId && <><dt>Room ID</dt><dd>{op.roomId}</dd></>}</dl>
      {op.error && <p>{requestMessage(op.error)}</p>}
      <button type="button" disabled={p.busy || reviewActive || !model.accounts.some(a => a.instanceId === op.instanceId)}
        onClick={() => onDraft({...newInboxDraft, panel: "add", mode: "reuse", instanceId: op.instanceId, name: op.label, recoveryOperationId: op.id})}>
        Recover using a joined room</button>
    </section>)}
    {legacy && <section className="zn-requests__panel"><h2>Previous intake</h2><p>{legacy.roomName} · {legacy.recordCount} retained {legacy.recordCount === 1 ? "request" : "requests"}</p>
      <p>Migration keeps the saved cursor, original receipts, and pending requests. The migrated inbox starts paused and grants no new permissions.</p>
      <button type="button" disabled={p.busy || reviewActive} onClick={() => onAction({operation: legacy.enabled ? "pause-legacy" : "review-migration"})}>
        {legacy.enabled ? "Pause old receiver" : "Review migration"}</button>
    </section>}
    {review && reviewActive && (p.openReviewId === review.id ? <IntakeReviewPanel review={review} busy={p.busy} onAction={onAction}/> :
      <section className="zn-requests__panel"><h2>Saved review</h2><p>{review.title} · {review.roomName} · {review.userId}</p>
        <button type="button" disabled={p.busy} onClick={() => p.onOpenReview(review.id)}>Open saved review</button></section>)}
    {!model.accounts.length && <section className="zn-requests__panel"><h2>Connect an operating account</h2>
      <p>Sign in to Matrix to create or select an inbox room.</p><HubNavigationLink href="/settings?component=matrix" onNavigate={p.onNavigate}>Open Matrix settings →</HubNavigationLink></section>}
    {!reviewActive && !legacy && model.accounts.length > 0 && (configure ? <section className="zn-requests__panel">
      <h2 tabIndex={-1} ref={heading}>Receive requests in {inbox.label}</h2><p>{inbox.roomName} · {inbox.roomId}</p>
      <fieldset disabled={p.busy}><AccountField accounts={model.accounts} account={account} locked={false}
        onAccount={instanceId => onDraft({...draft, instanceId})}/>
        <label className="zn-requests__checkbox"><input type="checkbox" checked={draft.includeOwnMessages}
          onChange={event => onDraft({...draft, includeOwnMessages: event.target.checked})}/>Include messages sent by this operating account</label>
        <p>Normally only other senders create requests. Include this account for shared-account testing.</p>
        <div className="zn-requests__actions"><button type="button" className="zn-requests__primary" disabled={!account}
          onClick={() => account && onAction({operation: "review-enable", inboxId: inbox.id, instanceId: account.instanceId, includeOwnMessages: draft.includeOwnMessages})}>Review receiving</button>
          <button type="button" onClick={() => onDraft({...newInboxDraft})}>Close</button></div>
      </fieldset></section> : add && <RoomForm {...p}/>)}
  </div>;
}
