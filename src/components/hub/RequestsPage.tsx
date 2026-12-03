"use client";
// @refresh reset
// Session draft restoration survives refresh; old hook/model layouts must not survive code changes.
import {hubStatusReader} from "@/lib/hub/status-reader.mjs";
import {visiblePoll} from "@/lib/hub/visible-poll.mjs";
import {saveWarmRequests,takeWarmRequests} from "@/lib/setup/requests-warm.mjs";
import {entryNavigationComplete} from "@/lib/setup/entry-navigation.mjs";
import {Suspense,useCallback, useEffect, useRef, useState} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import {
  RequestsWorkbench, isRequestsModel, newInboxDraft, operatingAccount, requestMessage,
  type InboxAction, type InboxDraft, type IntakeReview, type RequestRow,
  type RequestsModel, type RoomOptions
} from "@/vendor/zenith-ui/Requests/RequestsWorkbench";

type Snapshot = RequestsModel & {
  schema: "zenith.hub-inboxes.v2";
  csrf: string;
  result?: {kind: IntakeReview["kind"]; inboxId: string; caseReadAccess?: {state: "separate-permission-required"; namespaceId: string}};
};
type View = {selectedId: string; filter: string; draft: InboxDraft};
const endpoint = "/api/requests/inboxes";
const viewKey = "zenith:requests:view:v2";
const reviewFor = (model: RequestsModel | null | undefined, setup: boolean) => setup ? model?.review : model?.caseReview || model?.review;
const defaultView = (): View => ({selectedId: "", filter: "", draft: {...newInboxDraft}});

export function readRequestsView(storage: Pick<Storage, "getItem">,scope?:string): View {
  const view = defaultView();
  const text = (value: unknown, limit = 1024) => typeof value === "string" && value.length <= limit ? value : "";
  try {
    const raw = storage.getItem(viewKey);
    if (!raw) return {...view, selectedId: text(storage.getItem("zenith:requests:selected"))};
    if (raw.length > 16384) return view;
    const saved = JSON.parse(raw);
    if(scope&&saved.scope&&saved.scope!==scope)return view;
    view.selectedId = text(saved?.selectedId);
    view.filter = text(saved?.filter);
    const d = saved?.draft;
    if (d && typeof d === "object") {
      const recoveryOperationId = text(d.recoveryOperationId);
      view.draft = {
        panel: recoveryOperationId || d.panel === "add" ? "add" : d.panel === "configure" ? "configure" : "auto",
        mode: recoveryOperationId || d.mode === "reuse" ? "reuse" : "create",
        name: typeof d.name === "string" ? text(d.name, 120) : "Requests",
        roomId: text(d.roomId), instanceId: text(d.instanceId), inboxId: text(d.inboxId),
        recoveryOperationId, includeOwnMessages: d.includeOwnMessages === true
      };
    }
  } catch { /* A fresh tab or unavailable session store can still receive requests. */ }
  return view;
}

export function isSnapshot(value: unknown): value is Snapshot {
  return isRequestsModel(value) && (value as Partial<Snapshot>).schema === "zenith.hub-inboxes.v2"
    && typeof (value as Partial<Snapshot>).csrf === "string" && Boolean((value as Partial<Snapshot>).csrf);
}

export async function warmRequests(){
 const value=await hubStatusReader.read(endpoint);
 if(!isSnapshot(value))throw Error("Requests could not be prepared.");
 saveWarmRequests(value);
}

type ResponseBody = Partial<Snapshot> & Partial<RoomOptions> & {status?: RequestRow["status"]; error?: string};
type Action = InboxAction | {operation: "rooms"; instanceId: string};
async function callInbox(signal: AbortSignal, write?: {csrf: string; action: Action}): Promise<ResponseBody> {
  const timeout = (write?.action.operation === "apply-review" || write?.action.operation === "apply-case-review") ? 300000 : write ? 60000 : 12000;
  const response = await fetch(endpoint, {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    ...(write && {method: "POST", headers: {"content-type": "application/json", "x-zenith-csrf": write.csrf},
      body: JSON.stringify({schema: "zenith.hub-inbox-action.v2", ...write.action})})
  });
  const body = await response.json();
  if (!response.ok) throw Error(typeof body?.error === "string" ? body.error : "intake_unavailable");
  if (!body || typeof body !== "object") throw Error("intake_unavailable");
  return body;
}

const friendly = (error: unknown) => error instanceof Error ? requestMessage(error.message) : requestMessage("intake_unavailable");

function RequestsContent({setup = false}: {setup?: boolean}) {
  const router = useRouter();
  const search=useSearchParams();
  const requestedId=search.get("request");
  const requestedRef=useRef(requestedId);requestedRef.current=requestedId;
  const [snapshotValue, setSnapshot] = useState<Snapshot | null>(()=>{const value=takeWarmRequests()||hubStatusReader.peek(endpoint);return isSnapshot(value)?value:null;});
  const snapshot = isSnapshot(snapshotValue) ? snapshotValue : null;
  const [view, setView] = useState<View>(defaultView);
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh,setFresh]=useState(false);
  const freshRef=useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openReviewId, setOpenReviewId] = useState("");
  const [roomOptions, setRoomOptions] = useState<(RoomOptions & {binding: string}) | null>(null);
  const [roomAttempt, setRoomAttempt] = useState(0);
  const roomReading = useRef(false);
  const latest = useRef<Snapshot | null>(snapshot);
  const viewScope=useRef(snapshot?.csrf||"");
  const lifetime = useRef<AbortController | null>(null);
  const reading = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const dismissedReview = useRef("");
  const applyUnconfirmed = useRef("");
  const [reconciling, setReconciling] = useState(false);

  const publish = useCallback((next: Snapshot) => {
    if(viewScope.current!==next.csrf){viewScope.current=next.csrf;try{const saved=readRequestsView(window.sessionStorage,next.csrf);setView(requestedRef.current?{...saved,selectedId:requestedRef.current,filter:""}:saved);}catch{}setOpenReviewId("");setRoomOptions(null);}
    latest.current = next;
    setSnapshot(next);
  }, []);

  const refresh = useCallback(async () => {
    const life = lifetime.current;
    if (!life || life.signal.aborted || writing.current || reading.current) return;
    const read = new AbortController();
    reading.current = read;
    try {
      const value = await hubStatusReader.read(endpoint,{signal:AbortSignal.any([life.signal, read.signal])});
      if (read.signal.aborted || life.signal.aborted) return;
      if (!isSnapshot(value)) throw Error("intake_unavailable");
      const prior = isSnapshot(latest.current) ? reviewFor(latest.current,setup) : null;
      const nextReview=reviewFor(value,setup);
      if (prior && prior.id !== nextReview?.id) {
        setOpenReviewId("");
        setNotice(nextReview ? "The saved review changed. Open it to inspect the current scope." : "The previous review ended. Review your choices again.");
      }
      if (applyUnconfirmed.current) {
        // A lost response must be reconciled by GET before offering a fresh review.
        if (nextReview?.id === applyUnconfirmed.current) dismissedReview.current = nextReview.id;
        applyUnconfirmed.current = "";
        setReconciling(false);
      }
      publish(value);freshRef.current=true;setFresh(true);
      setError(current => current.startsWith("Refresh failed.") ? "" : current);
    } catch (e) {
      if (!read.signal.aborted && !life.signal.aborted) {freshRef.current=false;setFresh(false);setError("Refresh failed. " + friendly(e));}
    } finally {
      if (reading.current === read) reading.current = null;
    }
  }, [publish,setup]);

  useEffect(() => {
    const timing=entryNavigationComplete();
    if(timing){const main=document.getElementById("hub-main");if(main)for(const [name,value]of Object.entries(timing))main.dataset[name]=String(Math.round(value as number));}
    const life = new AbortController();
    lifetime.current = life;
    try {
      const restoredView=readRequestsView(window.sessionStorage,viewScope.current);
      setView(restoredView);
    } catch {}
    setRestored(true);
    const stop=visiblePoll(refresh);
    const unsubscribe=hubStatusReader.subscribe(({reason,urls}: {reason:string;urls:string[]})=>{if(!urls.includes(endpoint))return;freshRef.current=false;setFresh(false);reading.current?.abort();reading.current=null;if(reason==='session'){latest.current=null;setSnapshot(null);setView(defaultView());}void refresh();});
    return () => {
      life.abort();
      reading.current?.abort();
      reading.current = null;
      stop();unsubscribe();
    };
  }, [refresh]);
  useEffect(() => {
    if (!restored||!fresh||!latest.current?.csrf) return;
    try {sessionStorage.setItem(viewKey, JSON.stringify({...view,scope:latest.current.csrf}));} catch {}
  }, [view, restored, fresh]);

  useEffect(()=>{
    if(restored&&requestedId&&requestedId.length<=1024)setView(old=>({...old,selectedId:requestedId,filter:""}));
  },[restored,requestedId]);
  const review = reviewFor(snapshot,setup);
  useEffect(() => {
    if (!review) return;
    const timer = window.setTimeout(() => {
      const current = latest.current;
      if (!current || reviewFor(current,setup)?.id !== review.id) return;
      dismissedReview.current = review.id;
      publish(review.kind === "case" ? {...current,caseReview:null} : {...current, review: null});
      setOpenReviewId("");
      setNotice("This review expired. Review your choices again.");
    }, Math.max(0, review.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [review?.id, review?.expiresAt, publish,setup]); // The snapshot is polled, the review deadline is fixed.

  const visibleReview = review && review.id !== dismissedReview.current ? review : null;
  const account = snapshot && operatingAccount(snapshot, view.draft);
  const roomForm = view.draft.panel === "add" || (view.draft.panel === "auto" && !snapshot?.inboxes.length);
  const activeReview = visibleReview && !snapshot?.operations.some(op => op.id === visibleReview.id);
  const roomBinding = setup && restored && roomForm && !activeReview && !snapshot?.legacy?.required && view.draft.mode === "reuse" && account
    ? JSON.stringify([account.instanceId, account.endpoint, account.userId, account.deviceId]) : "";
  const csrf = snapshot?.csrf;
  const roomInstanceId = account?.instanceId;
  useEffect(() => {
    setRoomOptions(null);
    roomReading.current = false;
    if (!roomBinding || !roomInstanceId || !csrf) return;
    const controller = new AbortController();
    roomReading.current = true;
    void callInbox(controller.signal, {csrf, action: {operation: "rooms", instanceId: roomInstanceId}}).then(value => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(value.rooms) || typeof value.complete !== "boolean") throw Error("intake_unavailable");
      setRoomOptions({instanceId: roomInstanceId, binding: roomBinding, rooms: value.rooms, complete: value.complete});
    }).catch(e => {if (!controller.signal.aborted) setError(friendly(e));})
      .finally(() => {if (!controller.signal.aborted) roomReading.current = false;});
    return () => controller.abort();
  }, [roomBinding, roomInstanceId, csrf, roomAttempt]);

  async function act(action: InboxAction) {
    const current = isSnapshot(latest.current) ? latest.current : null, life = lifetime.current;
    if (!freshRef.current || writing.current || !current || !life || life.signal.aborted || applyUnconfirmed.current) return;
    const applying=action.operation === "apply-review" || action.operation === "apply-case-review";
    const actionReview=action.operation === "apply-case-review" ? current.caseReview : current.review;
    if (applying && (actionReview?.id !== action.reviewId || openReviewId !== action.reviewId
      || dismissedReview.current === action.reviewId || actionReview.expiresAt <= Date.now())) return;
    reading.current?.abort();
    reading.current = null;
    writing.current = true;
    hubStatusReader.invalidate();
    setBusy(true);
    setError("");
    setNotice("");
    let reload = false;
    try {
      const value = await callInbox(life.signal, {csrf: current.csrf, action});
      if (life.signal.aborted) return;
      if (action.operation === "request-state") {
        if (!value.status || typeof value.status.request_state !== "string") throw Error("intake_unavailable");
        publish({...current, records: current.records.map(row => row.id === action.id ? {...row, status: value.status} : row)});
      } else if (action.operation === "review-room" || action.operation === "review-enable" || action.operation === "review-migration" || action.operation === "review-case" || action.operation === "review-case-retry") {
        const proposed=action.operation === "review-case" || action.operation === "review-case-retry" ? value.caseReview : value.review;
        if (!proposed?.id || proposed.expiresAt <= Date.now()) throw Error("intake_review_expired");
        publish(proposed.kind === "case" ? {...current,caseReview:proposed} : {...current, review: proposed});
        setOpenReviewId(proposed.id);
      } else {
        if (!isSnapshot(value)) throw Error("intake_unavailable");
        publish(value);
        setOpenReviewId("");
        if (applying) {
          const result = value.result;
          const inboxId = result?.inboxId || actionReview?.inboxId;
          const inbox = value.inboxes.find(item => item.id === inboxId);
          if (result?.kind === "case") {
            setNotice("Case created. Its retained creation receipt is shown with the Request.");
          } else if (inbox && !inbox.enabled) {
            setView(old => ({...old, draft: {...newInboxDraft, panel: "configure", inboxId: inbox.id, instanceId: inbox.instanceId}}));
            setNotice(inbox.label + " is ready. Review receiving when you want to enable it.");
          } else if (inbox) {
            setView(old => ({...old, draft: {...newInboxDraft}}));
            setNotice("Receiving enabled for " + inbox.label + "." + (result?.caseReadAccess ? " Review Case read access for this inbox to include its Cases." : ""));
          }
        }
      }
    } catch (e) {
      if (life.signal.aborted) return;
      setError(friendly(e));
      if (applying) {
        applyUnconfirmed.current = action.reviewId;
        setReconciling(true);
        setOpenReviewId("");
        setNotice("Checking the saved operation before another review.");
      }
      if (e instanceof Error && ["intake_review_expired", "intake_review_changed", "intake_review_implementation_changed", "intake_migration_source_changed"].includes(e.message)) {
        dismissedReview.current = actionReview?.id || "";
        setOpenReviewId("");
      }
      reload = true;
    } finally {
      if (!life.signal.aborted) {
        hubStatusReader.invalidate();
        writing.current = false;
        setBusy(false);
        void refresh();
      }
    }
  }

  return <RequestsWorkbench setup={setup} model={snapshot && {...snapshot, review: snapshot.review?.id === dismissedReview.current ? null : snapshot.review, caseReview: snapshot.caseReview?.id === dismissedReview.current ? null : snapshot.caseReview}}
    draft={view.draft} filter={view.filter} selectedId={view.selectedId} openReviewId={openReviewId}
    options={roomOptions?.binding === roomBinding ? roomOptions : null} busy={busy || reconciling || !fresh} notice={notice || (snapshot&&!fresh?"Showing saved Requests while checking current state…":"")} error={error}
    onNavigate={href => router.push(href)} onOpenReview={setOpenReviewId} onReload={() => void refresh()}
    onAction={action => void act(action)}
    onLoadRooms={() => {if (!roomReading.current) setRoomAttempt(attempt => attempt + 1);}}
    onDraft={draft => {setError(""); setNotice(""); setView(old => ({...old, draft}));}}
    onFilter={filter => setView(old => ({...old, filter}))}
    onSelect={id => {
      setView(old => ({...old, selectedId: id}));
      if (latest.current?.records.find(row => row.id === id)?.state === "received") void act({operation: "request-state", id});
    }}/>;
}

export function RequestsPage(props:{setup?:boolean}){return <Suspense fallback={<p role="status">Opening Requests…</p>}><RequestsContent {...props}/></Suspense>;}
