"use client";
import {visiblePoll} from "@/lib/hub/visible-poll.mjs";
import {hubStatusReader} from "@/lib/hub/status-reader.mjs";
import {createEntryPreparation} from "@/lib/setup/entry-preparation.mjs";
import {entryTargetKey} from "@/lib/setup/entry-target.mjs";
import {beginEntryNavigation,entryConsumed} from "@/lib/setup/entry-navigation.mjs";
import {regenerateProviderSignIn} from "@/lib/setup/sign-in-recovery.mjs";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {ResourceCanvas,ResourceFlow} from "@/vendor/zenith-ui/YourHub/YourHub";
import { HermesSetupLanding } from "@/vendor/zenith-ui/HubSetup/HubSetup";
import {
  HermesConfigurationSummary,
  HermesWelcomeFrame,
  HermesWelcomeReview,
  HermesWelcomeProgress,
  HermesWelcomeModel,
  type WelcomeConnectionMode,
} from "@/vendor/zenith-ui/HubSetup/HermesWelcome";
import type {
  HermesBackendSelection,
  HermesModelOptions,
} from "@/vendor/zenith-ui/HubSetup/HermesModelPicker";
import {
  welcomeState,
  welcomeLandingState,
} from "@/lib/setup/welcome-state.mjs";
import {
  withSuggestedModel,
  withDefaultConfiguration,
  modelChoiceKey,
} from "@/lib/setup/model-choice.mjs";

export function HermesWelcomePage({configurationOnly=false,initialInstanceId}:{configurationOnly?:boolean;initialInstanceId?:string}={}) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<any>(()=>hubStatusReader.peek('/api/setup')||hubStatusReader.peek('/api/setup?view=welcome')),
    [error, setError] = useState(""),
    [connectionError, setConnectionError] = useState(""),
    [busy, setBusy] = useState(false);
  const [targetId, setTargetId] = useState<string|undefined>(initialInstanceId),
    [plan, setPlan] = useState<any>(null),
    [editing, setEditing] = useState(false),
    [expanded, setExpanded] = useState(configurationOnly);
  const [instanceName, setInstanceName] = useState("hermes-local"),
    [port, setPort] = useState<number>();
  const [installationId, setInstallationId] = useState("");
  const [mode, setMode] = useState<WelcomeConnectionMode>(null),
    [value, setValue] = useState<HermesBackendSelection>({});
  const [options, setOptions] = useState<HermesModelOptions>(),
    [modelLoading, setModelLoading] = useState(false),
    [catalogs, setCatalogs] = useState<Record<string, any>>({});
  const [entry,setEntry]=useState<{phase:string;message:string;key?:string;preparationMs?:number}>({phase:"preparing",message:"Checking the installed software…"});
  const entryController=useRef<ReturnType<typeof createEntryPreparation>|null>(null);
  const [freshAt, setFreshAt] = useState(0),
    [now, setNow] = useState(Date.now());
  const mounted = useRef(false),
    latest = useRef<any>(snapshot),
    currentRead = useRef<AbortController | null>(null),
    expandedRef = useRef(configurationOnly),
    applied = useRef<{ id: string; action: string } | null>(null);
  const draft = useRef(value),
    loaded = useRef(""),
    requested = useRef(new Set<string>()),
    hydrated = useRef("");
  function receive(next: any) {
    if (!mounted.current || !Array.isArray(next.instances)) return;
    if (
      latest.current?.csrf === next.csrf &&
      next.revision < latest.current.revision
    )
      return;
    latest.current = next;
    setPlan((current: any) =>
      current?.action === "install" &&
      next.hermesInstallations?.some((i: any) => i.compatible)
        ? null
        : current &&
            (current.revision !== next.revision ||
              current.controllerSession !== next.csrf)
          ? { ...current, invalidated: true }
          : current,
    );
    setSnapshot(next);
    setFreshAt(Date.now());
    window.dispatchEvent(
      new CustomEvent("zenith:hub-setup-snapshot", { detail: next }),
    );
  }
  async function refresh() {
    if (currentRead.current) return;
    const abort = new AbortController();
    currentRead.current = abort;
    const timer = setTimeout(() => abort.abort(), 15000);
    try {
      const next=await hubStatusReader.read(expandedRef.current?"/api/setup":"/api/setup?view=welcome",{signal:abort.signal});
      if(next.mode!=="local")throw Error("Guided setup is disabled.");
      if (currentRead.current === abort) {
        receive(next);
        setConnectionError("");
        return next;
      }
    } catch (e) {
      if (mounted.current && currentRead.current === abort)
        setConnectionError(
          (e as Error).name === "AbortError"
            ? "The Hub check timed out. Your work is retained; retry the check."
            : (e as Error).message,
        );
    } finally {
      clearTimeout(timer);
      if (currentRead.current === abort) currentRead.current = null;
    }
  }
  useEffect(() => {
    mounted.current = true;
    const stop=visiblePoll(refresh,{interval:15000});
    const unsubscribe=hubStatusReader.subscribe(({reason,urls}: {reason:string;urls:string[]})=>{if(!urls.some(u=>u.startsWith('/api/setup')))return;setFreshAt(0);currentRead.current?.abort();currentRead.current=null;if(reason==='session'){latest.current=null;setSnapshot(null);}if(!document.hidden)void refresh();});
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const focus = () => {if(!document.hidden)void refresh();};

    window.addEventListener("zenith:hub-setup-refresh", focus);

    return () => {
      mounted.current = false;
      stop();unsubscribe();
      clearInterval(tick);
      const pending = currentRead.current;
      currentRead.current = null;
      pending?.abort();

      window.removeEventListener("zenith:hub-setup-refresh", focus);

    };
  }, []);
  const state = welcomeState(snapshot, targetId || snapshot?.welcomeTargetId),
    instance = state.instance;
  const stale = !freshAt || now - freshAt > 30000,
    disabled = busy || stale || snapshot?.busy === true;
  async function action(
    operation: string,
    fields: Record<string, unknown> = {},
    timeout = 120000,
  ) {
    const current = latest.current;
    if (!current?.csrf)
      throw Error("Check the Hub connection before continuing.");
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Zenith-CSRF": current.csrf,
      },
      body: JSON.stringify({
        schema: "zenith.hub-setup-action.v1",
        operation,
        ...fields,
      }),
      signal: AbortSignal.timeout(timeout),
    });
    const next = await response.json();
    if (!response.ok)
      throw Error(
        next.error
          ? next.error.replaceAll("_", " ")
          : "The action could not be completed. Check retained progress before retrying.",
      );
    if(!["prepare-entry","entry-status","consume-entry"].includes(operation))hubStatusReader.invalidate();
    receive(next);
    return next;
  }
  async function run(task: () => Promise<any>) {
    setBusy(true);
    setError("");
    try {
      return await task();
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function change(patch: Partial<HermesBackendSelection>) {
    setValue((current) => {
      const next = { ...current, ...patch };
      draft.current = next;
      return next;
    });
  }
  const key =
    snapshot?.root && instance ? snapshot.root + "/" + instance.instanceId : "";
  useEffect(() => {
    if (!key || hydrated.current === key) return;
    hydrated.current = key;
    let saved: any = null;
    try {
      saved = JSON.parse(
        sessionStorage.getItem("zenith.hermes.welcome.draft") || "null",
      );
    } catch {}
    const retained =
      state.operation?.state === "retryable"
        ? state.operation.requestedBackend
        : undefined;
    const initial =
      saved?.key === key ? saved.value : retained || instance.config;
    setValue(initial || {});
    draft.current = initial || {};
    setMode(
      saved?.key === key
        ? saved.mode
        : initial?.modelName
          ? initial.providerId === "llamacpp"
            ? "local"
            : initial.providerId === "custom" || !initial.providerId
              ? "server"
              : "provider"
          : null,
    );
    setOptions(undefined);
    setCatalogs({});
    loaded.current = "";
    requested.current.clear();
  }, [key]);
  useEffect(() => {
    if (!key || hydrated.current !== key) return;
    try {
      sessionStorage.setItem(
        "zenith.hermes.welcome.draft",
        JSON.stringify({ key, mode, value }),
      );
    } catch {}
  }, [key, mode, value]);
  async function modelRequest(request: Record<string, unknown>) {
    if (!instance) return;
    setModelLoading(true);
    try {
      const result = await action("hermes-model", {
        instanceId: instance.instanceId,
        modelRequest: request,
      });
      return result.data;
    } finally {
      if (mounted.current) setModelLoading(false);
    }
  }
  async function loadOptions() {
    const data = await modelRequest({ action: "options" });
    if (data) {
      setOptions(data);
      // Keep an in-progress choice; hydrate only an untouched form from Hermes's main model slot.
      const initial = withDefaultConfiguration(draft.current, data.configuration);
      if (initial !== draft.current) {
        change(initial);
        setMode(initial.providerId === "llamacpp" ? "local" : initial.providerId === "custom" ? "server" : "provider");
      }
    }
    return data;
  }
  async function loadModels(selection = draft.current) {
    const choice = { ...selection },
      catalogKey = modelChoiceKey(instance.instanceId, choice);
    const data = await modelRequest(
      choice.providerId === "custom"
        ? { action: "endpoint-models", endpoint: choice.modelEndpoint, ...(choice.secretRef ? { secretRef: choice.secretRef } : {}) }
        : { action: "models", providerId: choice.providerId },
    );
    if (data) {
      setCatalogs((all) => ({ ...all, [catalogKey]: data }));
      setValue((current) => {
        const next = withSuggestedModel(current, choice, data);
        draft.current = next;
        return next;
      });
    }
  }
  useEffect(() => {
    if (
      !editing ||
      !key ||
      !instance?.installed ||
      instance.partial ||
      loaded.current === key ||
      state.phase === "working" ||
      state.phase === "reconcile"
    )
      return;
    loaded.current = key;
    void run(loadOptions);
  }, [key, instance?.installed, instance?.partial, state.phase, editing]);
  const provider = options?.providers.find((p) => p.id === value.providerId);
  useEffect(() => {
    if (
      !instance ||
      mode !== "provider" ||
      !provider?.credentialConfigured ||
      modelLoading
    )
      return;
    const catalogKey = modelChoiceKey(instance.instanceId, value);
    if (requested.current.has(catalogKey)) return;
    requested.current.add(catalogKey);
    void run(() => loadModels(value));
  }, [
    instance?.instanceId,
    mode,
    provider?.id,
    provider?.credentialConfigured,
    modelLoading,
  ]);
  async function review(actionName: string) {
    await run(async () => {
      if(actionName==='start'){
        const current=await hubStatusReader.read('/api/setup',{force:true});
        if(!mounted.current)return;
        receive(current);setConnectionError('');
        if(!current.instances.some((i:any)=>i.instanceId===instance?.instanceId&&i.componentId==='hermes'&&i.mode==='install'))throw Error('Select the existing Hermes installation again before reviewing Start.');
      }
      const fields: Record<string, unknown> = {
        action: actionName,
        welcome: true,
        expectedRevision: latest.current.revision,
      };
      if (instance) fields.instanceId = instance.instanceId;
      else
        fields.selection = [
          {
            componentId: "hermes",
            instanceId: instanceName,
            mode: "install",
            config: port ? { port } : {},
          },
        ];
      if (actionName === "setup-hermes") fields.backend = draft.current;
      if (actionName === "create-guide-profile" && !instance) {
        fields.installationId =
          installationId ||
          snapshot.hermesInstallations?.find((i: any) => i.compatible)?.id ||
          snapshot.hermesInstallations?.[0]?.id;
        fields.defaultConfiguration = true;
      }
      const result = await action("plan", fields);
      if (!expandedRef.current) {
        void action("cancel", { planId: result.plan.id }).catch(() => {});
        return;
      }
      setPlan({ ...result.plan, controllerSession: latest.current.csrf });
    });
  }
  async function apply() {
    await run(async () => {
      const chosen = plan;
      await action("apply", { planId: chosen.id, background: true });
      applied.current = { id: chosen.id, action: chosen.action };
      setPlan(null);
      setEditing(
        chosen.action === "create-guide-profile" && expandedRef.current,
      );
    });
  }
  function closeExpanded() {
    expandedRef.current = false;
    setExpanded(false);
    setEditing(false);
    const reviewPlan = plan;
    setPlan(null);
    if (reviewPlan)
      void action("cancel", { planId: reviewPlan.id }).catch(() => {});
    if(configurationOnly)router.push("/settings");
  }
  function keepCurrentConfiguration() {
    if(!configurationOnly){closeExpanded();return;}
    const saved={...instance.config};draft.current=saved;setValue(saved);
    setMode(saved.providerId==="llamacpp"?"local":saved.providerId==="custom"||!saved.providerId?"server":"provider");
    setError("");setEditing(false);
  }
  function openExpanded(configure = false) {
    expandedRef.current = true;
    setExpanded(true);
    setEditing(configure);
    if (state.phase === "install") void review("install");
  }
  useEffect(() => {
    const pending = applied.current;
    if (!pending) return;
    const operation = snapshot?.operations?.find(
      (o: any) => o.id === pending.id,
    );
    if (operation?.state !== "complete") return;
    applied.current = null;
    if (pending.action === "create-guide-profile") {
      if (expandedRef.current) setEditing(true);
    } else {
      expandedRef.current = configurationOnly;
      setExpanded(configurationOnly);
      setEditing(false);
    }
  }, [snapshot, plan, configurationOnly]);
  const phase = plan
    ? "review"
    : editing &&
        instance?.installed &&
        ["ready", "start", "connecting"].includes(state.phase)
      ? "model"
      : state.phase;
  const titles: Record<string, string> = {
    checking: "Checking Hermes…",
    install: "Your Hub starts with Hermes",
    installation: "Connect installed Hermes",
    resume: "Continue installing Hermes",
    "choose-instance": "Choose your Hermes installation",
    review:
      plan?.action === "create-guide-profile"
        ? "Use Hermes default configuration"
        : ["install", "resume-install"].includes(plan?.action)
          ? "Install Hermes from source"
          : "Set up Hermes",
    working: ["install", "resume-install"].includes(state.operation?.action)
      ? "Installing Hermes"
      : "Setting up Hermes",
    reconcile: "Check retained progress",
    model: instance?.backendConfigured ? "Model connection" : "How should Hermes answer?",
    start: "Start your Hermes",
    connecting: "Check the Hermes connection",
    ready: configurationOnly ? "Hermes" : instance?.welcomeEnteredAt
      ? "Welcome to your Hub"
      : "Hermes is ready",
  };
  const landing = welcomeLandingState(snapshot, state);
  const targetKey=entryTargetKey(snapshot,instance?.instanceId);
  const preparationKey=(snapshot?.csrf||"")+targetKey;
  const mayPrepare=!configurationOnly&&landing.installed&&state.phase!=="choose-instance"&&!busy&&!expanded&&!snapshot?.busy;
  useEffect(()=>{
    if(!mayPrepare)return;
    const selected=instance?.instanceId,key=preparationKey;
    const controller=createEntryPreparation({
      prepare:async({fresh=false}={})=>{
        const result=await action("prepare-entry",{entryVersion:3,...(fresh?{freshInspection:true}:{}),...(selected?{instanceId:selected}:{})});
        if(result.ready){
          const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(targetKey)))).map(v=>v.toString(16).padStart(2,"0")).join("");
          if(result.targetBinding!==digest)throw Error("The installation changed. Refresh its configuration.");
        }
        return result;
      },
      check:(entryTicket:string,consume:boolean)=>action(consume?"consume-entry":"entry-status",{entryTicket},8000),
      warm:async()=>{
        // Next's public prefetch returns void. Await the UI module, HTML and inbox read as well.
        router.prefetch("/hub/requests");
        const [page,response]=await Promise.all([import("./RequestsPage"),fetch("/hub/requests",{cache:"no-store",signal:AbortSignal.timeout(15000)})]);
        if(!response.ok)throw Error("Requests could not be prepared.");
        await response.text();await page.warmRequests();
      },
      register:async(prepared:any)=>{
        await action("finish-welcome",{entryOnly:true,expectedRevision:latest.current.revision,...(selected?{instanceId:selected}:{}),...(prepared.inspectionHandle?{inspectionHandle:prepared.inspectionHandle}:{})});
        await refresh();
      },
      navigate:()=>{entryConsumed();router.push("/hub");},
      publish:(next:any)=>setEntry({...next,key}),
      visible:()=>!document.hidden,
    });
    entryController.current=controller;void controller.start();
    const focus=()=>{if(!document.hidden)controller.recheck();};
    window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
    return()=>{controller.dispose();if(entryController.current===controller)entryController.current=null;window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
    // The key includes controller session and saved target bindings, excluding transient observations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[mayPrepare,preparationKey,router]);
  const entryPhase=entry.key===preparationKey?entry.phase:"preparing";
  const entryMessage=entry.key===preparationKey?entry.message:"Checking the installed software…";
  const content = (
    <HermesWelcomeFrame
      embedded
      title={titles[phase] || "Welcome"}
      description={
        phase === "install"
          ? "Hermes helps you set up and use your Hub. First, install it on this Mac."
          : phase === "model"
            ? instance?.backendConfigured ? "Your model connection is saved. Review changes only when you want to update it." : "Hermes needs a model to answer you. Choose a connection to get started."
            : undefined
      }
      error={
        connectionError ||
        error ||
        (snapshot && stale
          ? "The Hub check is out of date. Recheck before continuing."
          : "")
      }
      onRetry={() => {
        setError("");
        void refresh();
      }}
    >
      {phase === "checking" && <p role="status">Connecting to this Hub…</p>}
      {instance &&
        state.instances.length > 1 &&
        !["working", "reconcile", "review"].includes(phase) && (
          <label>
            Hermes installation
            <select
              value={instance.instanceId}
              disabled={disabled}
              onChange={(e) =>
                void run(async () => {
                  const id = e.target.value;
                  await action("select-hermes", {
                    instanceId: id,
                    expectedRevision: latest.current.revision,
                  });
                  setTargetId(id);
                  closeExpanded();
                })
              }
            >
              {state.instances.map((i: any) => (
                <option key={i.instanceId} value={i.instanceId}>
                  {i.instanceId}
                </option>
              ))}
            </select>
          </label>
        )}
      {phase === "choose-instance" && (
        <div className="zn-welcome__choices">
          {state.instances.map((i: any) => (
            <button
              type="button"
              key={i.instanceId}
              onClick={() =>
                void run(async () => {
                  await action("select-hermes", {
                    instanceId: i.instanceId,
                    expectedRevision: latest.current.revision,
                  });
                  setTargetId(i.instanceId);
                  closeExpanded();
                })
              }
            >
              {i.instanceId}
            </button>
          ))}
        </div>
      )}
      {phase === "installation" && (
        <>
          <p>Choose the installed Hermes software to configure its default model provider.</p>
          <label>
            Hermes installation
            <select
              value={installationId || snapshot.hermesInstallations?.find((i: any) => i.compatible)?.id || snapshot.hermesInstallations?.[0]?.id || ""}
              disabled={disabled}
              onChange={(e) => setInstallationId(e.target.value)}
            >
              {(snapshot.hermesInstallations || []).map((i: any) => (
                <option key={i.id} value={i.id} disabled={!i.compatible}>
                  {i.source || i.launcher}{!i.compatible ? " · incompatible" : ""}
                </option>
              ))}
            </select>
          </label>
          {snapshot.hermesInstallations?.filter((i: any) => !i.compatible).map((i: any) => <p key={i.id}>{i.reason}</p>)}
          <button type="button" className="zn-setup__primary" disabled={disabled || !snapshot.hermesInstallations?.some((i: any) => i.compatible)} onClick={() => void review("create-guide-profile")}>
            Use default configuration
          </button>
        </>
      )}
      {phase === "install" && (
        <>
          <p>
            Build the release-pinned Hermes source in its own private instance.
            Configuration comes next.
          </p>
          <dl className="zn-welcome__facts">
            <dt>Source</dt>
            <dd>
              {
                snapshot.catalog.components.find((c: any) => c.id === "hermes")
                  ?.source.repository
              }
            </dd>
            <dt>Destination</dt>
            <dd>
              {snapshot.root}/instances/{instanceName}
            </dd>
          </dl>
          <button
            type="button"
            className="zn-setup__primary"
            disabled={disabled}
            onClick={() => void review("install")}
          >
            Install Hermes
          </button>
          <details>
            <summary>Installation options</summary>
            <label>
              Instance name
              <input
                disabled={disabled}
                value={instanceName}
                onChange={(e) => setInstanceName(e.target.value)}
              />
            </label>
            <label>
              Private API port
              <input
                type="number"
                min={1024}
                max={65535}
                value={port || ""}
                placeholder="Choose automatically"
                disabled={disabled}
                onChange={(e) =>
                  setPort(e.target.value ? Number(e.target.value) : undefined)
                }
              />
            </label>
            <p>
              The installer prepares its own pinned runtime; no existing Hermes
              profile or account is copied.
            </p>
          </details>
        </>
      )}
      {phase === "resume" && (
        <>
          <p>
            Your incomplete installation is retained. Review its source and
            requirements before resuming.
          </p>
          <button
            type="button"
            className="zn-setup__primary"
            disabled={disabled}
            onClick={() => void review("resume-install")}
          >
            Review installation resume
          </button>
        </>
      )}
      {phase === "review" && (
        <HermesWelcomeReview
          plan={plan}
          busy={busy}
          onApply={() => void apply()}
          onRefresh={() => void review(plan.action)}
          onBack={() =>
            void run(async () => {
              await action("cancel", { planId: plan.id });
              setPlan(null);
            })
          }
        />
      )}
      {(phase === "working" || phase === "reconcile") && (
        <HermesWelcomeProgress
          operation={state.operation}
          busy={busy}
          onReconcile={
            phase === "reconcile"
              ? () =>
                  void run(async () => {
                    await action("reconcile");
                  })
              : undefined
          }
          onPauseResume={(job) =>
            void run(() =>
              modelRequest({
                action: job.canResume ? "local-resume" : "local-pause",
                jobId: job.jobId,
              }),
            )
          }
        />
      )}
      {configurationOnly && phase === "ready" && <HermesConfigurationSummary
        provider={options?.providers.find(p=>p.id===instance.config?.providerId)?.name||instance.config?.providerId}
        model={instance.config?.modelName}
        connection={stale?"Needs a fresh connection check":instance.running===false&&instance.mode!=="connect"?"Stopped":instance.observation?.reachable&&instance.observation?.chatAvailable?"Connected":"Needs a fresh connection check"}
        disabled={busy}
        connectionAction={{label:instance.running===false&&instance.mode==='install'?'Start Hermes':'Check connection',disabled:busy||snapshot?.busy===true,onClick:()=>{if(instance.running===false&&instance.mode==='install')void review('start');else void refresh();}}}
        onChange={instance.mode!=="connect"?()=>setEditing(true):undefined}
        onDone={closeExpanded}
      />}
      {phase === "model" && (
        <>
          <HermesWelcomeModel
            key={key}
            mode={mode}
            options={options}
            value={value}
            models={
              instance
                ? catalogs[modelChoiceKey(instance.instanceId, value)]
                    ?.models || []
                : []
            }
            loading={modelLoading}
            disabled={disabled}
            signIn={instance?.providerSignIn}
            onMode={(m) => {
              setMode(m);
              change({
                providerId:
                  m === "server"
                    ? "custom"
                    : m === "local"
                      ? "llamacpp"
                      : undefined,
                modelName: "",
                modelEndpoint: undefined,
                localModelId: undefined,
                contextLength: undefined,
                secretRef: undefined,
              });
            }}
            onChange={change}
            onRefreshOptions={() => void run(loadOptions)}
            onLoadModels={() => void run(() => loadModels())}
            onKey={async (apiKey) => {
              await run(async () => {
                await modelRequest({
                  action: "connect-key",
                  providerId: value.providerId,
                  apiKey,
                });
                await loadOptions();
                await loadModels();
              });
            }}
            onSignIn={() =>
              void run(() =>
                modelRequest({
                  action: "oauth-start",
                  providerId: value.providerId,
                }),
              )
            }
            onPoll={() =>
              void run(async () => {
                const login = instance.providerSignIn;
                const result = await modelRequest({
                  action: "oauth-poll",
                  providerId: login.providerId,
                  sessionId: login.session_id,
                });
                if (result.status === "approved") {
                  await loadOptions();
                  await loadModels();
                }
              })
            }
            onRegenerateSignIn={()=>void run(()=>regenerateProviderSignIn(modelRequest,value.providerId,instance?.providerSignIn))}
            onCancelSignIn={() =>
              void run(() =>
                modelRequest({
                  action: "oauth-cancel",
                  sessionId: instance.providerSignIn.session_id,
                }),
              )
            }
            onReview={() => void review("setup-hermes")}
          />
          {editing && (
            <button type="button" disabled={disabled} onClick={keepCurrentConfiguration}>
              Keep current configuration
            </button>
          )}
        </>
      )}
      {phase === "start" && (
        <>
          <p>
            Your configuration is saved. Start Hermes to use{" "}
            {instance.config.modelName}.
          </p>
          <button
            type="button"
            className="zn-setup__primary"
            disabled={disabled}
            onClick={() => void review("start")}
          >
            Start Hermes
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            Change configuration
          </button>
        </>
      )}
      {phase === "connecting" && (
        <>
          <p>
            Hermes is running, but its API has not responded yet. Your
            configuration is saved.
          </p>
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            Check connection
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            Configure
          </button>
        </>
      )}
      {editing &&
        !["working", "reconcile", "review", "model"].includes(phase) && (
          <button type="button" disabled={disabled} onClick={closeExpanded}>
            Back
          </button>
        )}
    </HermesWelcomeFrame>
  );
  if(configurationOnly)return <ResourceCanvas paused><main id="hub-main"><ResourceFlow title={titles[phase]||"Hermes"} eyebrow="SETTINGS & CONFIGURATION" onClose={closeExpanded}>
    {initialInstanceId&&snapshot&&!instance?<p role="alert">That Hermes installation is not available. Return to Settings and select an existing installation.</p>:content}
  </ResourceFlow></main></ResourceCanvas>;
  return (
    <HermesSetupLanding
      onOpenHub={()=>router.push("/hub")}
      configurationBusy={busy||snapshot?.busy===true}
      state={connectionError ? "unavailable" : landing.state}
      primaryLabel={landing.state!=="configure"||state.phase==="choose-instance"?landing.label:entryPhase==="registration-required"?"Register verified installation":entryPhase==="registering"?"Registering installation…":["ready","entering"].includes(entryPhase)?"Continue":entryPhase==="error"?"Retry preparation":entryPhase==="warming"?"Preparing Requests…":"Checking installation…"}
      continueDisabled={landing.state==="configure"&&state.phase!=="choose-instance"?(!mayPrepare||!["ready","registration-required","error"].includes(entryPhase)||stale):(busy||stale||snapshot?.busy===true)}
      onContinue={() => {
        if (
          landing.state !== "configure" ||
          state.phase === "choose-instance"
        ) {
          openExpanded(state.phase === "choose-instance");
          return;
        }
        if(entryPhase==="error"){entryController.current?.recheck();return;}
        if(entryPhase==="ready")beginEntryNavigation();
        void entryController.current?.continue();
      }}
      onConfigure={
        landing.installed && instance?.mode !== "connect"
          ? () => openExpanded(true)
          : undefined
      }
      statusMessage={error || (landing.state==="configure"&&state.phase!=="choose-instance"?entryMessage:landing.status)}
      unavailableReason={connectionError}
      onRetry={() => {
        setError("");
        entryController.current?.recheck({fresh:true});void refresh();
      }}
      expanded={expanded}
      configuration={expanded ? content : undefined}
      configurationTitle={titles[phase] || "Hermes setup"}
      onCloseConfiguration={closeExpanded}
      onGuideHost={(host) =>
        window.dispatchEvent(
          new CustomEvent("zenith:hermes-guide-host", { detail: { host } }),
        )
      }
    />
  );
}
