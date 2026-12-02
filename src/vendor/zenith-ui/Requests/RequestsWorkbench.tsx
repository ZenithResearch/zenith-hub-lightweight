"use client";
import {requestHeadline} from "./request-presentation.ts";
import {SubmittedMessage} from "./RequestSections.tsx";
import {RequestCard} from "./RequestCard.tsx";
import type {ComponentProps} from "react";
import {ResourceCanvas} from "../YourHub/YourHub.tsx";
import {HubNavigationLink} from "../MainHub/HubNavigation.tsx";
import {RequestCaseAction} from "./RequestCaseAction.tsx";
import {RequestsSetup,IntakeReviewPanel} from "./RequestsSetup.tsx";
import {isRequestsModel} from "./RequestsTypes.ts";
import type {RequestRow, RequestsModel} from "./RequestsTypes.ts";
import "./RequestsWorkbench.css";

export * from "./RequestsTypes.ts";

type Props = Omit<ComponentProps<typeof RequestsSetup>, "model"> & {
  model: RequestsModel | null;
  setup?: boolean;
  selectedId: string;
  filter: string;
  error: string;
  notice: string;
  onFilter: (id: string) => void;
  onSelect: (id: string) => void;
  onReload: () => void;
};

function RequestDetails({row, busy, onCheck,onAction}: {row: RequestRow; busy: boolean; onCheck: () => void;onAction:Props["onAction"]}) {
  const status = row.status;
  return <article className="zn-requests__panel" aria-label="Request details">
    {row.state === "received" && row.objectVersion ? <RequestCard request={{id:row.id,title:row.command.payload.summary,body:row.command.payload.details,inboxLabel:row.inboxLabel,receivedAt:row.receivedAt,objectVersion:row.objectVersion,sourceChanged:row.sourceChanged}}/> : <><h2>{requestHeadline(row.command.payload.summary,row.command.payload.details)}</h2><SubmittedMessage body={row.command.payload.details}/></>}
    <p>From {row.source.sender}</p>
    {row.sourceChanged && <p>The source message was edited or removed after receipt.</p>}
    <HubNavigationLink href={row.source.uri} target="_blank" rel="noreferrer">View source in Matrix ↗</HubNavigationLink>
    <h3>Service state</h3>
    {row.state === "received" ? <>
      {status ? <p>{status.request_state} · Version {status.request_version} · Checked {new Date(status.checkedAt).toLocaleString()}
        {status.case_id && <> · Case {status.case_id}</>}</p> : <p>Received. Current Service state has not been checked.</p>}
      <button type="button" disabled={busy} onClick={onCheck}>Check current state</button>
    </> : <p>Pending Service admission</p>}
    {row.state === "received"&&<RequestCaseAction row={row} busy={busy} onAction={onAction}/>}
    <details><summary>Receipt details</summary><dl><dt>Request</dt><dd>{row.id}</dd><dt>Room</dt><dd>{row.source.roomId}</dd>
      <dt>Received</dt><dd><time dateTime={row.receivedAt}>{new Date(row.receivedAt).toLocaleString()}</time></dd>
      {row.objectVersion && <><dt>Stored revision</dt><dd>{row.objectVersion.objectRevision} · {row.objectVersion.objectId}</dd></>}
    </dl></details>
  </article>;
}

function ReceivedRequests(p: Props & {model: RequestsModel}) {
  const {model} = p;
  const filter = model.inboxes.some(inbox => inbox.id === p.filter) ? p.filter : "";
  const rows = filter ? model.records.filter(row => row.inboxId === filter) : model.records;
  const selected = rows.find(row => row.id === p.selectedId);
  const hasReceiver = model.inboxes.some(inbox => inbox.enabled && (!filter || filter === inbox.id));
  return <div className="zn-requests__inbox">
    <section className="zn-requests__panel" aria-label="Received requests">
      <div className="zn-requests__heading"><h2>Received requests</h2>
        {hasReceiver && <button type="button" disabled={p.busy} onClick={() => p.onAction({operation: "check", inboxId: filter})}>Check now</button>}
      </div>
      <label>Inbox<select value={filter} onChange={event => p.onFilter(event.target.value)}>
        <option value="">All inboxes</option>{model.inboxes.map(i => <option key={i.id} value={i.id}>{i.label} · {i.roomId}</option>)}
      </select></label>
      {!rows.length ? <><p>{filter ? "No requests from this inbox in the current list." : "No requests received yet."}</p>
        {!model.inboxes.length && <HubNavigationLink href="/settings/requests" onNavigate={p.onNavigate}>Set up intake →</HubNavigationLink>}</> :
        <ul className="zn-requests__list">{rows.map(row => <li key={row.id}><button type="button"
          aria-pressed={selected?.id === row.id} onClick={() => p.onSelect(row.id)}>
          <strong>{requestHeadline(row.command.payload.summary,row.command.payload.details)}</strong><span title={row.source.sender}>{row.inboxLabel} · {row.source.sender.split(":")[0].replace(/^@/,"")}</span>
          <span>{row.state === "received" ? row.caseAction ? row.caseAction.state === "complete" ? "Case created" : "Conversion needs check" : row.status?.request_state || "Received" : "Admission pending"} · <time dateTime={row.receivedAt}>{new Date(row.receivedAt).toLocaleString()}</time></span>
        </button></li>)}</ul>}
      {model.hasMore && <p>The list covers the latest 500 requests across all inboxes. Earlier receipts are retained.</p>}
    </section>
    {model.caseReview?.kind === "case" && (p.openReviewId === model.caseReview.id ? <IntakeReviewPanel review={model.caseReview} busy={p.busy} onAction={p.onAction}/> : <section className="zn-requests__panel"><button type="button" disabled={p.busy} onClick={()=>p.onOpenReview(model.caseReview!.id)}>Open saved Case review</button></section>)}
    {selected && <RequestDetails key={selected.id} row={selected} busy={p.busy}
      onAction={p.onAction} onCheck={() => p.onAction({operation: "request-state", id: selected.id})}/>}
  </div>;
}

export function RequestsWorkbench(p: Props) {
  const model = isRequestsModel(p.model) ? p.model : null;
  const incompatible = p.model != null && !model;
  const encryptedPending = model?.encryptedPending?.filter(r => p.setup || !p.filter || r.inboxId === p.filter) || [];
  const rejected = model?.rejections?.filter(r => p.setup || !p.filter || r.inboxId === p.filter) || [];
  return <ResourceCanvas paused><main id="hub-main" className="zn-requests">
    <header><h1>{p.setup ? "Request intake" : "Requests"}</h1>{p.setup&&<HubNavigationLink href="/settings" onNavigate={p.onNavigate}>← Configuration &amp; settings</HubNavigationLink>}</header>
    <nav aria-label="Requests"><HubNavigationLink href={p.setup ? "/hub/requests" : "/settings/requests"} onNavigate={p.onNavigate}>
      {p.setup ? "Open Requests" : "Configure intake"}</HubNavigationLink></nav>
    {p.error && <div className="zn-requests__error" role="alert">{p.error} <button type="button" onClick={p.onReload}>Refresh status</button></div>}
    {p.notice && <p className="zn-requests__status" role="status">{p.notice}</p>}
    {incompatible && <div role="alert" className="zn-requests__error">Requests data changed format. Refresh the saved state before continuing. <button type="button" onClick={p.onReload}>Refresh status</button></div>}
    {encryptedPending.length > 0 && <details className="zn-requests__panel"><summary>Waiting for encryption keys ({encryptedPending.length})</summary>
      <p>Other valid messages can still arrive. These messages stay tied to the Matrix device that first received them; no keys or trust are changed automatically.</p>
      <ul>{encryptedPending.map(row => <li key={row.roomId + row.eventId}>{model?.inboxes.find(i => i.id === row.inboxId)?.label || row.roomId}: {row.waitingForOriginalOperator ? "Waiting for original device " + row.deviceId : "Waiting for the room key"} · <a href={"https://matrix.to/#/" + encodeURIComponent(row.roomId) + "/" + encodeURIComponent(row.eventId)} target="_blank" rel="noreferrer">View in Matrix</a></li>)}</ul>
      <HubNavigationLink href="/settings?component=matrix" onNavigate={p.onNavigate}>Matrix settings →</HubNavigationLink>
      <p>Showing up to the latest 100 pending messages across all inboxes.</p>
    </details>}
    {rejected.length > 0 && <details className="zn-requests__panel"><summary>Messages not admitted ({rejected.length})</summary>
      <p>These messages could not become requests. Hub retains no message text for them. Other valid messages can still arrive.</p>
      <ul>{rejected.map(row => <li key={row.roomId + row.eventId}>{model?.inboxes.find(i => i.id === row.inboxId)?.label || row.roomId}: {row.reason === "intake_message_too_large" ? "Over the text limit" : row.reason === "intake_encrypted_event_too_large" ? "Over the encrypted event limit" : row.reason === "intake_invalid_encrypted_event" ? "Invalid encrypted event" : "Invalid text"} · <a href={"https://matrix.to/#/" + encodeURIComponent(row.roomId) + "/" + encodeURIComponent(row.eventId)} target="_blank" rel="noreferrer">View in Matrix</a></li>)}</ul>
      <p>Showing up to the latest 100 rejected messages across all inboxes.</p>
    </details>}
    {model ? (p.setup ? <RequestsSetup {...p} model={model}/> : <ReceivedRequests {...p} model={model}/>) :
      !p.error && !incompatible && <p role="status">Reading requests…</p>}
  </main></ResourceCanvas>;
}
