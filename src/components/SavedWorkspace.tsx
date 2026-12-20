import DescriptionPermission from './DescriptionPermission.js';
import AccessibilityTools from './AccessibilityTools';
import type { MeetingAnswer, MeetingListItem, SearchHit, WorkspaceSession } from "../../sdk/client.js";
import type { Citation, MeetingCommand, PendingChange, SavedDecision, SavedSegment, WorkspaceMeeting } from "../shared/savedMeeting.js";

type WorkspaceConfig = { embedOrigins: string[]; demo?: boolean; brand?: string; provider?: string; recordings: boolean };

import WorkspaceHelp from './WorkspaceHelp.tsx';
import React, { useEffect, useRef, useState } from "react";
import { createMicawsClient } from "../../sdk/client.js";
import { draftVault } from "../services/recoveryDraft.js";
import MeetingView from "./MeetingView.tsx";
import { correctionContextKey } from "../shared/savedMeeting.js";
import {AutoReviewControls, ProposedWording} from "./AutoReviewControls.js";
import {useAutomaticReview} from "../hooks/useAutomaticReview.js";
import CorrectionReview from "./CorrectionReview.js";
import TranscriptCorrection from "./TranscriptCorrection.tsx";
import { formatTime } from "../shared/formatTime.js";
import "./savedWorkspace.css";

function References({ citations = [], onSelect }: { citations?: Citation[]; onSelect: (citation: Citation) => void }) {
  return (
    <span className="evidence-links">
      {citations.length ? (
        citations.map((c, i) => (
          <button aria-description="Open the transcript passage supporting this evidence."
            type="button"
            key={`${c.segmentId}-${i}`}
            title={c.quote}
            onClick={() => onSelect(c)}
            aria-label={`View evidence: ${c.quote}`}
          >
            Source {i + 1}
          </button>
        ))
      ) : (
        <span className="muted">No current source attached</span>
      )}
    </span>
  );
}

export default function SavedWorkspace() {
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [token, setToken] = useState("");
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const [connection, setConnection] = useState("Not connected");
  const [error, setError] = useState("");
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [meeting, setMeeting] = useState<WorkspaceMeeting | null>(null);
  const [saving, setSaving] = useState(false);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [draft, setDraft] = useState<PendingChange | null>(null);
  const [source, setSource] = useState<SavedSegment | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [answer, setAnswer] = useState<MeetingAnswer | null>(null);
  const [asking, setAsking] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const vault = useRef<Awaited<ReturnType<typeof draftVault>> | null>(null);
  const active = useRef<string | null>(null);
  const generation = useRef(0);
  const displayedMeeting = useRef(meeting);
  const savingRef = useRef(false);
  const client = React.useMemo(() => createMicawsClient({ token }), [token]);
  const editable = session?.role === "editor";

  useEffect(() => {
    fetch("/api/v1/config")
      .then((r) => {
        if (!r.ok)
          throw new Error(
            "Start the saved-meeting server to use this workspace.",
          );
        return r.json();
      })
      .then(setConfig)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!config || window.parent === window) return;
    const receive = (event: MessageEvent) => {
      if (
        event.source !== window.parent ||
        !config.embedOrigins.includes(event.origin)
      )
        return;
      if (
        event.data?.type === "micaws:session" &&
        typeof event.data.token === "string" &&
        event.data.token.length < 10000
      )
        setToken(event.data.token);
    };
    window.addEventListener("message", receive);
    for (const origin of config.embedOrigins)
      window.parent.postMessage({ type: "micaws:ready" }, origin);
    return () => window.removeEventListener("message", receive);
  }, [config]);

  async function open(id: string, api = client, identity = session) {
    const version = ++generation.current;
    setError("");
    setDraft(null);
    setMeeting(null);
    vault.current = null;
    active.current = id;
    setSource(null);
    setAnswer(null);
    setHits([]);
    setRecordingUrl("");
    try {
      const m = await api.get(id);
      let v = null;
      let recovered = null;
      if (identity?.role === "editor") {
        const { key } = await api.request<{ key: string }>(
          `/api/v1/meetings/${id}/recovery-key`,
        );
        v = await draftVault(key);
        recovered = await v.read(id);
      }
      if (version !== generation.current) return;
      vault.current = v;
      setMeeting(m);
      setMemoryOnly(false);
      setDraft(recovered);
      try {
        sessionStorage.setItem(`micaws-last:${identity?.org}`, id);
      } catch {
        /* optional navigation recovery */
      }
    } catch (cause) {
      const e = cause instanceof Error ? cause : new Error(String(cause));
      if (version === generation.current) setError(e.message);
    }
  }
  useEffect(() => {
    const version = ++generation.current;
    active.current = null;
    setMeeting(null);
    setSession(null);
    setMeetings([]);
    setSaving(false);
    vault.current = null;
    if (!token) return;
    client
      .session()
      .then(async (identity) => {
        if (version !== generation.current) return;
        setSession(identity);
        setError("");
        if (identity.meetingId)
          await open(identity.meetingId, client, identity);
        else {
          const list = await client.list();
          if (version !== generation.current) return;
          setMeetings(list);
          let last;
          try {
            last = sessionStorage.getItem(`micaws-last:${identity.org}`);
          } catch {
            /* optional */
          }
          if (last && list.some((m) => m.id === last))
            await open(last, client, identity);
        }
      })
      .catch((e) => {
        if (version === generation.current) setError(e.message);
      });
    return () => {
      generation.current++;
    };
  }, [client]);
  useEffect(() => {
    displayedMeeting.current = meeting;
  }, [meeting]);

  useEffect(() => {
    if (!meeting || !session) return;
    const id = meeting.id;
    const version = generation.current;
    const controller = new AbortController();
    let loadedRevision = meeting.revision;
    let wantedRevision = loadedRevision;
    let refreshing = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const isCurrent = () =>
      !controller.signal.aborted && active.current === id && generation.current === version;
    const knownRevision = () => Math.max(
      loadedRevision,
      displayedMeeting.current?.id === id ? displayedMeeting.current.revision : 0,
    );

    function scheduleRefresh(delay = 0) {
      if (!isCurrent() || refreshing || timer !== undefined || wantedRevision <= knownRevision()) return;
      // Give events already arriving together a chance to share one GET.
      timer = setTimeout(() => {
        timer = undefined;
        if (isCurrent() && wantedRevision > knownRevision()) void refresh();
      }, delay);
    }

    async function refresh() {
      refreshing = true;
      let delay = 0;
      try {
        const updated = await client.get(id, controller.signal);
        if (!isCurrent()) return;
        loadedRevision = Math.max(loadedRevision, updated.revision);
        setMeeting(current => current?.id === id && updated.revision > current.revision ? updated : current);
        if (updated.revision < wantedRevision) delay = 250;
      } catch {
        // The stream has already accepted these notifications. Keep the target
        // locally so a transient GET failure does not require another edit.
        delay = 1500;
      } finally {
        refreshing = false;
        scheduleRefresh(delay);
      }
    }

    void client.watch(
      id,
      ({ revision }) => {
        if (!Number.isSafeInteger(revision)) return;
        wantedRevision = Math.max(wantedRevision, revision);
        scheduleRefresh();
      },
      controller.signal,
      (status) => {
        if (controller.signal.aborted) return;
        setConnection(status);
        if (status.startsWith("Session expired")) {
          setToken("");
          setError(status);
          setMeeting(null);
          setRecordingUrl("");
          active.current = null;
          generation.current++;
        }
      },
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [meeting?.id, client, session]);
  useEffect(() => {
    setAnswer(null);
    setHits([]);
    setSource(null);
  }, [meeting?.inputVersion]);
  useEffect(
    () => () => {
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    },
    [recordingUrl],
  );
  useEffect(() => {
    if (!draft && !saving) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, saving]);

  async function finishDraft(id: string, pending: PendingChange, version: number) {
    const store = vault.current;
    if (!store || version !== generation.current) return;
    store.clear(id, pending.key);
    const next = await store.read(id);
    if (version === generation.current) {
      setDraft(next);
      setMemoryOnly(false);
    }
  }

  async function send(command: MeetingCommand, recovery: PendingChange | null = null) {
    if (!editable || !meeting || savingRef.current || (draft && !recovery))
      return;
    const id = meeting.id;
    const version = generation.current;
    const v = vault.current;
    savingRef.current = true;
    setSaving(true);
    setError("");
    const pending = recovery || {
      revision: meeting.revision,
      command,
      key: crypto.randomUUID(),
    };
    let retained = !!recovery && !memoryOnly;
    let committed = false;
    try {
      if (!v)
        throw new Error(
          "Secure draft recovery is unavailable. Reconnect before saving.",
        );
      if (!retained) await v.save(id, pending);
      retained = true;
      if (version !== generation.current) return;
      setMemoryOnly(false);
      setDraft(pending);
      let revision = pending.revision;
      if (recovery && pending.command.type === "segments")
        revision = (await client.get(id)).revision;
      const updated = await client.command(
        id,
        revision,
        pending.command,
        pending.key,
      );
      committed = true;
      if (version === generation.current) {
        setMeeting((current) =>
          current && current.revision > updated.revision ? current : updated,
        );
        await finishDraft(id, pending, version);
      }
    } catch (cause) {
      const e = cause instanceof Error ? cause : new Error(String(cause));
      if (version !== generation.current) return;
      if (committed) {
        setError("The server saved your change, but local recovery could not be updated. " + e.message);
      } else {
        setMemoryOnly(!retained);
        setDraft(pending);
        setError(e.message + (retained
          ? " Your pending change is retained on this device."
          : " This change is only in this tab. Keep it open and retry before leaving."));
      }
    } finally {
      savingRef.current = false;
      if (version === generation.current) setSaving(false);
    }
  }
  function selectCitation(c: Pick<Citation, "segmentId" | "revision">) {
    const segment = meeting?.segments.find(
      (s) => s.id === c.segmentId && s.revision === c.revision,
    );
    if (!segment) {
      setError("That source has changed. Refresh the evidence.");
      return;
    }
    setSource(segment);
    if (audio.current) {
      audio.current.currentTime = segment.time;
      audio.current.play().catch(() => {});
    }
    setTimeout(() => document.getElementById("source-inspector")?.focus(), 0);
  }
  async function run(fn: () => void | Promise<void>) {
    setError("");
    try {
      await fn();
    } catch (cause) {
      const e = cause instanceof Error ? cause : new Error(String(cause));
      setError(e.message);
    }
  }
  const originalPassages = React.useMemo(() => new Map(meeting?.originalPassages?.map(s => [s.id, s])), [meeting?.originalPassages]);
  const awaitingCorrection = meeting && (meeting.lastCorrectionVersion ?? 0) > meeting.processedVersion;
  const locked = !editable || saving || !!draft;
  const canReview = !!meeting && editable && meeting.status === "open" && !!config?.provider && config.provider !== "mock";
  const autoReview = useAutomaticReview(meeting?.segments ?? [], canReview, meeting?.id ?? "", async (i,signal)=>{
    const m=meeting!;
    const p=m.segments[i];
    const result=await client.suggestCorrection(m.id,p.id,p.revision,signal);
    if(result.contextKey!==correctionContextKey(m.segments,i)) throw new Error("Nearby speech changed. Review the updated passage.");
    return result;
  });
  function correctionNotice(target:string) {
    const ids=meeting?.correctionReviews?.[target];
    if (!ids?.length || !meeting) return null;
    return <div className="correction-notice">
      <p>A supporting passage changed. Review the protected wording.</p>
      {ids.map(id=>{
        const s=meeting.segments.find(p=>p.id===id);
        return s && <button aria-description="Read the source passage associated with this correction." key={id} type="button" onClick={()=>selectCitation({
          segmentId:id,revision:s.revision,
        })}>Read passage at {formatTime(s.time)}</button>;
      })}
      {editable && <button aria-description="Acknowledge that you checked the revised source." type="button" disabled={locked} onClick={()=>send({type:"acknowledgeCorrection",target})}>Mark reviewed</button>}
    </div>;
  }
  const sameSeries = meetings.filter(
    (m) =>
      meeting &&
      m.id !== meeting.id &&
      meeting.series &&
      m.series === meeting.series,
  );

  return (
    <main className="saved-shell">
      <AccessibilityTools />
      <header id="help-account" tabIndex={-1} className="saved-header">
        <a className="brand" href="/workspace">
          <span className="brand-mark" aria-hidden="true">
            M
          </span>
          {config?.brand || "MICAWS"}
        </a>
        <span className="saved-badge">Meeting library</span>
        <span role="status">{session ? connection : "Secure workspace"}</span>
        {session && (
          <button aria-description="Disconnect this browser from the saved workspace."
            onClick={() => {
              if (draft && memoryOnly && !window.confirm("Disconnect and lose the change stored only in this tab?")) return;
              setToken("");
              setDraft(null);
              setRecordingUrl("");
            }}
          >
            Disconnect
          </button>
        )}
      </header>
      <WorkspaceHelp mode="saved" demo={config?.demo} />
      {error && (
        <p role="alert" className="saved-alert">
          {error}
        </p>
      )}
      {!session ? (
        <section id="help-connect" tabIndex={-1} className="saved-welcome">
          <p className="eyebrow">Keep the conversation connected</p>
          <h1>Your meetings, with the evidence.</h1>
          <p>
            Reopen your work, trace a decision to its source, and carry progress
            into the next meeting.
          </p>
          {config?.demo && (
            <button aria-description="Connect to the temporary sample workspace."
              onClick={() =>
                run(async () => {
                  const r = await fetch("/api/v1/demo-session");
                  if (!r.ok) throw new Error("Demo unavailable");
                  setToken((await r.json()).token);
                })
              }
            >
              Open sample workspace
            </button>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setToken(String(new FormData(e.currentTarget).get("session") ?? "").trim());
              e.currentTarget.reset();
            }}
          >
            <label>
              Short-lived workspace token
              <input
                name="session"
                type="password"
                autoComplete="off"
                required
                placeholder="Provided by your meeting company"
              />
            </label>
            <button aria-description="Open the saved workspace with your session token." disabled={!config}>Connect</button>
          </form>
          <p className="muted">
            Use a browser session token, never a service API key. Tokens are
            kept in memory. After a refresh, reconnect to recover saved meetings
            and encrypted pending edits.
          </p>
        </section>
      ) : (
        <>
          {!session.meetingId && (
            <section id="help-library" tabIndex={-1} className="saved-library" aria-label="Saved meetings">
              <div>
                <h1>Meeting library</h1>
                <p>Saved to your organization. Select a meeting to continue.</p>
              </div>
              <button aria-description="Reload the list of meetings you can access."
                onClick={() =>
                  run(async () => setMeetings(await client.list()))
                }
              >
                Refresh library
              </button>
              {editable && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    run(async () => {
                      const m = await client.create({
                        title: String(data.get("title") ?? ""),
                        series: String(data.get("series") ?? ""),
                      });
                      setMeetings(await client.list());
                      await open(m.id);
                    });
                  }}
                >
                  <label>
                    Meeting title
                    <input name="title" maxLength={200} required />
                  </label>
                  <label>
                    Series / project
                    <input
                      name="series"
                      maxLength={100}
                      placeholder="Optional, for related meetings"
                    />
                  </label>
                  <button aria-description="Create a saved meeting with the entered details." disabled={saving || !!draft}>New meeting</button>
                </form>
              )}
              <nav className="meeting-tiles" aria-label="Choose meeting">
                {meetings.map((m) => (
                  <button aria-description="Open this meeting and its saved content."
                    key={m.id}
                    disabled={saving || !!draft}
                    aria-current={meeting?.id === m.id ? "page" : undefined}
                    onClick={() => open(m.id)}
                  >
                    <strong>{m.title}</strong>
                    <span>
                      {m.series || "Independent meeting"} · {m.status}
                    </span>
                  </button>
                ))}
              </nav>
            </section>
          )}
          {meeting && (
            <>
              <section id="help-meeting" tabIndex={-1} className="saved-meeting-heading">
                <div>
                  <p className="eyebrow">
                    {meeting.series || "Meeting workspace"}
                  </p>
                  <h1>{meeting.title}</h1>
                  <p role="status">
                    {saving
                      ? "Saving…"
                      : draft
                        ? memoryOnly ? "Unsaved change in this tab only" : "Pending change retained on this device"
                        : `Saved · revision ${meeting.revision}`}{" "}
                    ·{" "}
                    {meeting.processing === "idle"
                      ? "Up to date"
                      : meeting.processing}
                  </p>
                  {meeting.processingError && (
                    <p role="alert">{meeting.processingError}</p>
                  )}
                  {config?.provider === "mock" && (
                    <p className="muted">
                      Mock mode: extractive examples only. AI questions and
                      translations are unavailable.
                    </p>
                  )}
                </div>
                <div className="saved-actions">
                  <button aria-description="Toggle whether the meeting accepts new passages."
                    disabled={locked}
                    onClick={() =>
                      send({
                        type: meeting.status === "open" ? "finish" : "reopen",
                      })
                    }
                  >
                    {meeting.status === "open"
                      ? "Finish meeting"
                      : "Reopen meeting"}
                  </button>
                  <button aria-description="Queue another processing pass for this meeting."
                    disabled={locked}
                    onClick={() => send({ type: "retry" })}
                  >
                    Reprocess
                  </button>
                  <button aria-description="Download the saved meeting as a JSON file."
                    onClick={() => {
                      const url = URL.createObjectURL(
                        new Blob([JSON.stringify(meeting, null, 2)], {
                          type: "application/json",
                        }),
                      );
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "meeting.json";
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                  >
                    Export
                  </button>
                  <button aria-description="Permanently remove this meeting and its recording after confirmation."
                    disabled={locked}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Permanently delete this meeting and its stored recording?",
                        )
                      )
                        run(async () => {
                          await client.remove(meeting.id);
                          active.current = null;
                          generation.current++;
                          setMeeting(null);
                          setRecordingUrl("");
                          if (!session.meetingId)
                            setMeetings(await client.list());
                        });
                    }}
                  >
                    Delete
                  </button>
                </div>
              </section>
              {draft && (
                <aside id="help-recovery" tabIndex={-1} className="saved-alert" aria-label="Recovered change">
                  <strong>Pending change</strong>
                  <p>
                    Review this change before retrying. Conflicting map
                    edits are never overwritten automatically.
                  </p>
                  <details>
                    <summary>View pending change</summary>
                    <pre>{JSON.stringify(draft.command, null, 2)}</pre>
                  </details>
                  <button aria-description="Send the retained change to the server again."
                    disabled={saving}
                    onClick={() => send(draft.command, draft)}
                  >
                    {memoryOnly ? "Retry unsaved change" : "Retry retained change"}
                  </button>
                  <button aria-description="Discard the pending local change after confirmation."
                    disabled={saving}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Discard this unsaved change? Saved meeting data stays intact.",
                        )
                      ) {
                        setError("");
                        if (memoryOnly) {
                          setMemoryOnly(false);
                          setDraft(null);
                        } else {
                          void run(() => finishDraft(meeting.id, draft, generation.current));
                        }
                      }
                    }}
                  >
                    Discard pending change
                  </button>
                </aside>
              )}
              <MeetingView key={meeting.id}
                hideSummary
                onSelectNode={(node) => {
                  const target = "node:" + node.id;
                  if (meeting.correctionReviews?.[target]?.length) {
                    const details = document.getElementById("saved-map-evidence") as HTMLDetailsElement | null;
                    if (details) details.open = true;
                    document.getElementById("review-"+target)?.focus();
                    return;
                  }
                  const c = meeting.evidence[target]?.[0];
                  if (c) selectCitation(c);
                  else {
                    setSource(null);
                    setError(
                      "This topic has no current source attached. Add one in Map and task evidence.",
                    );
                  }
                }}
                taskEvidence={(task) => (
                  <>{correctionNotice("task:"+task.id)}<References
                    citations={meeting.evidence[`task:${task.id}`]}
                    onSelect={selectCitation}
                  /></>
                )}
                state={meeting.state}
                onEdit={
                  locked
                    ? undefined
                    : (edit) => {
                        const next = edit(meeting.state);
                        send({ type: "edit", state: next });
                      }
                }
                segments={meeting.segments}
                pendingCount={meeting.processing === "idle" ? 0 : 1}
                summary={{ status: "idle", data: null, error: null }}
                onSeek={
                  recordingUrl
                    ? (time) => {
                        if (!audio.current) return;
                        audio.current.currentTime = time;
                        audio.current.play().catch(() => {});
                      }
                    : undefined
                }
                translations={meeting.segments.map(
                  (s) => meeting.translations[s.id]?.text || "",
                )}
                translationLanguage={meeting.translationLanguage}
                mapTools={
                  <>{!locked && <DescriptionPermission nodes={meeting.state.nodes} allowed={new Set(meeting.editableSummaryIds)}
                    onChange={(id, allow) => send({type: "descriptionPermission", id, allow})}/>}
                    <span className="muted" role="status">{awaitingCorrection
                      ? "Transcript corrected. The map and tasks may still reflect the earlier wording."
                      : "Evidence and summaries below"}</span></>
                }
                transcriptTools={
                  <p className="muted">
                    Original transcript is preserved. Edit passages in
                    “Transcript corrections” below.
                  </p>
                }
              />
              <div className="saved-grid">
                <section id="help-highlights" tabIndex={-1} className="saved-card">
                  <h2>Cited highlights</h2>
                  {awaitingCorrection && <p role="status">Rechecking highlights against the corrected transcript.</p>}
                  {meeting.summary.length ? (
                    meeting.summary.map((p, i) => (
                      <article key={i}>
                        <p>{p.text}</p>
                        <References
                          citations={p.citations}
                          onSelect={selectCitation}
                        />
                      </article>
                    ))
                  ) : (
                    <p>
                      Highlights appear after processing. Correcting a cited passage removes its old highlights until reassessment.
                    </p>
                  )}
                  <details id="saved-map-evidence">
                    <summary>Map and task evidence</summary>
                    {[
                      ...meeting.state.nodes.map((n) => ({
                        id: `node:${n.id}`,
                        text: n.label,
                      })),
                      ...meeting.state.actionItems.map((t) => ({
                        id: `task:${t.id}`,
                        text: t.text,
                      })),
                    ].map((item) => (
                      <article id={"review-"+item.id} tabIndex={-1} key={item.id}>
                        {correctionNotice(item.id)}
                        <strong>{item.text}</strong>
                        <References
                          citations={meeting.evidence[item.id]}
                          onSelect={selectCitation}
                        />
                        {editable && (
                          <select
                            aria-label={`Attach source for ${item.text}`}
                            disabled={locked}
                            value=""
                            onChange={(e) => {
                              const s = meeting.segments.find(
                                (s) => s.id === e.target.value,
                              );
                              if (s)
                                send({
                                  type: "evidence",
                                  target: item.id,
                                  citations: [
                                    {
                                      segmentId: s.id,
                                      revision: s.revision,
                                      quote: s.text,
                                    },
                                  ],
                                });
                            }}
                          >
                            <option value="">Attach / replace source…</option>
                            {meeting.segments.map((s) => (
                              <option key={s.id} value={s.id}>
                                {formatTime(s.time)} {s.text.slice(0, 70)}
                              </option>
                            ))}
                          </select>
                        )}
                      </article>
                    ))}
                  </details>
                </section>
                <section id="help-search" tabIndex={-1} className="saved-card">
                  <h2>Search and ask</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const id = meeting.id;
                      run(async () => {
                        const result = await client.search(id, query);
                        if (active.current === id) setHits(result);
                      });
                    }}
                  >
                    <label>
                      Find something in this meeting
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        maxLength={1000}
                        required
                        placeholder="Why did we change the launch date?"
                      />
                    </label>
                    <div className="saved-actions">
                      <button aria-description="Find passages matching your search text.">Search transcript</button>
                      <button aria-description="Ask a question about this meeting using the configured AI provider."
                        type="button"
                        disabled={
                          asking || !query.trim() || config?.provider === "mock"
                        }
                        onClick={() =>
                          run(async () => {
                            const id = meeting.id;
                            setAsking(true);
                            try {
                              const result = await client.ask(id, query);
                              if (active.current === id) setAnswer(result);
                            } finally {
                              setAsking(false);
                            }
                          })
                        }
                      >
                        {asking ? "Checking evidence…" : "Ask this meeting"}
                      </button>
                    </div>
                  </form>
                  {answer && (
                    <article aria-live="polite">
                      <p>{answer.answer}</p>
                      <References
                        citations={answer.citations}
                        onSelect={selectCitation}
                      />
                      <p className="muted">
                        AI answer. Verify its cited passages.
                      </p>
                    </article>
                  )}
                  {hits.map((s) => (
                    <article key={s.id}>
                      <p>{s.text}</p>
                      <References
                        citations={[
                          {
                            segmentId: s.id,
                            revision: s.revision,
                            quote: s.text,
                          },
                        ]}
                        onSelect={selectCitation}
                      />
                    </article>
                  ))}
                </section>
                <section
                  className="saved-card"
                  id="source-inspector"
                  tabIndex={-1}
                >
                  <h2>Source passage</h2>
                  {source ? (
                    <>
                      <p>
                        <strong>
                          {formatTime(source.time)} ·{" "}
                          {source.speaker || "Speaker not identified"}
                        </strong>
                      </p>
                      <blockquote>{source.text}</blockquote>
                      {recordingUrl && (
                        <button aria-description="Open this source passage in the transcript."
                          onClick={() =>
                            selectCitation({
                              segmentId: source.id,
                              revision: source.revision,
                            })
                          }
                        >
                          Play this moment
                        </button>
                      )}
                    </>
                  ) : (
                    <p>
                      Select a source link to inspect the original words and
                      jump to the recording.
                    </p>
                  )}
                  {meeting.recording && !recordingUrl && (
                    <button aria-description="Load the saved audio for playback."
                      onClick={() =>
                        run(async () => {
                          const id = meeting.id;
                          const blob = await client.recording(id);
                          if (active.current === id)
                            setRecordingUrl(URL.createObjectURL(blob));
                        })
                      }
                    >
                      Load private recording
                    </button>
                  )}
                  {recordingUrl && (
                    <audio
                      ref={audio}
                      controls
                      src={recordingUrl}
                      aria-label="Saved meeting recording"
                    />
                  )}
                  {editable && config?.recordings && (
                    <label>
                      Upload aligned WAV recording (64 MiB maximum)
                      <input
                        type="file"
                        accept=".wav,audio/wav"
                        disabled={locked}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 64 * 1024 * 1024) {
                            setError("Recording exceeds 64 MiB.");
                            return;
                          }
                          run(async () => {
                            const id = meeting.id;
                            const version = generation.current;
                            const updated = await client.uploadRecording(
                              id,
                              meeting.revision,
                              file,
                            );
                            if (active.current === id && generation.current === version) {
                              setMeeting(current => current?.id === id && updated.revision > current.revision ? updated : current);
                              setRecordingUrl("");
                            }
                          });
                        }}
                      />
                    </label>
                  )}
                  <p className="muted">
                    Recording time zero must match the transcript. Storage is
                    private; playback requires meeting access.
                  </p>
                </section>
                <section id="help-decisions" tabIndex={-1} className="saved-card">
                  <h2>Decisions and open questions</h2>
                  {awaitingCorrection && <p>Decisions are being reassessed after a transcript correction.</p>}
                  {meeting.decisions.map((d) => (
                    <article key={d.id}>
                      <span className="saved-badge">
                        {d.kind} ·{" "}
                        {d.confirmed ? "Human confirmed" : "AI suggestion"}
                      </span>
                      <p>{d.text}</p>
                      {correctionNotice("decision:"+d.id)}
                      <References
                        citations={d.citations}
                        onSelect={selectCitation}
                      />
                      {!d.confirmed && (
                        <button aria-description="Confirm this proposed decision."
                          disabled={locked}
                          onClick={() =>
                            send({
                              type: "decision",
                              decision: { ...d, confirmed: true },
                            })
                          }
                        >
                          Confirm classification
                        </button>
                      )}
                      {d.kind === "question" && d.confirmed && (
                        <button aria-description="Toggle whether this decision is resolved."
                          disabled={locked}
                          onClick={() =>
                            send({
                              type: "decision",
                              decision: { ...d, resolved: !d.resolved },
                            })
                          }
                        >
                          {d.resolved ? "Reopen question" : "Mark resolved"}
                        </button>
                      )}
                      {d.supersedes && (
                        <p className="muted">
                          Replaces decision from an earlier meeting
                        </p>
                      )}
                    </article>
                  ))}
                  {editable && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        const supersedes = String(data.get("supersedes") ?? "");
                        const s = meeting.segments.find(
                          (s) => s.id === data.get("source"),
                        );
                        send({
                          type: "decision",
                          decision: {
                            id: crypto.randomUUID(),
                            text: String(data.get("text") ?? ""),
                            kind: data.get("kind") as SavedDecision["kind"],
                            confirmed: true,
                            supersedes: supersedes
                              ? {
                                  meetingId: supersedes.split("/")[0],
                                  decisionId: supersedes.split("/")[1],
                                }
                              : null,
                            citations: s
                              ? [
                                  {
                                    segmentId: s.id,
                                    revision: s.revision,
                                    quote: s.text,
                                  },
                                ]
                              : [],
                          },
                        });
                      }}
                    >
                      <label>
                        Record a human-reviewed item
                        <textarea name="text" required maxLength={2000} />
                      </label>
                      <label>
                        Classification
                        <select name="kind">
                          <option value="decision">Confirmed decision</option>
                          <option value="proposal">Proposal</option>
                          <option value="question">Open question</option>
                        </select>
                      </label>
                      <label>
                        Source
                        <select name="source">
                          <option value="">
                            Manual entry (no transcript evidence)
                          </option>
                          {meeting.segments.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.text.slice(0, 90)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Replaces earlier decision
                        <select name="supersedes">
                          <option value="">Does not replace a decision</option>
                          {sameSeries.flatMap((m) =>
                            m.decisions
                              .filter(
                                (d) => d.confirmed && d.kind === "decision",
                              )
                              .map((d) => (
                                <option
                                  key={`${m.id}-${d.id}`}
                                  value={`${m.id}/${d.id}`}
                                >
                                  {m.title}: {d.text}
                                </option>
                              )),
                          )}
                        </select>
                      </label>
                      <button aria-description="Apply the changes entered for this item." disabled={locked}>Save item</button>
                    </form>
                  )}
                </section>
              </div>
              <section id="help-progress" tabIndex={-1} className="saved-card">
                <h2>Task progress</h2>
                  {awaitingCorrection && <p>Review tasks after the corrected passage has been processed.</p>}
                {meeting.state.actionItems.length ? (
                  meeting.state.actionItems.map((t) => (
                    <label key={t.id} className="task-progress">
                      <span>{t.text}</span>
                      <select
                        disabled={locked}
                        value={meeting.taskStatus[t.id] || "open"}
                        onChange={(e) =>
                          send({
                            type: "task",
                            id: t.id,
                            status: e.target.value as WorkspaceMeeting["taskStatus"][string],
                          })
                        }
                      >
                        <option value="open">Open</option>
                        <option value="doing">In progress</option>
                        <option value="done">Done</option>
                      </select>
                      <References
                        citations={meeting.evidence[`task:${t.id}`]}
                        onSelect={selectCitation}
                      />
                    </label>
                  ))
                ) : (
                  <p>No agreed tasks captured yet.</p>
                )}
              </section>
              {editable && (
                <section id="help-corrections" tabIndex={-1} className="saved-card">
                  <h2>Transcript corrections</h2>
                  <p>
                    Corrections trigger reassessment. Intentional map and task
                    edits stay protected. Check the save status before leaving this page.
                  </p>
                  {canReview && <AutoReviewControls review={autoReview} open={()=>{
                    const details=document.getElementById("saved-correction-list") as HTMLDetailsElement | null;
                    if(details) details.open=true;
                    document.getElementById("passage-"+autoReview.proposal?.id)?.focus();
                  }}/>}
                  <details id="saved-correction-list">
                    <summary>
                      Review and correct passages ({meeting.segments.length})
                    </summary>
                    {meeting.segments.map((s, index) => (
                      <TranscriptCorrection
                        key={`${meeting.id}-${s.id}-${s.revision}`}
                        segment={s}
                        original={originalPassages.get(s.id)}
                        review={config?.provider && config.provider !== "mock" ? apply => autoReview.proposal?.id === s.id ? <ProposedWording review={autoReview} apply={apply}/> :
                          <CorrectionReview key={correctionContextKey(meeting.segments, index)}
                            request={async signal => {
                              const result = await client.suggestCorrection(meeting.id, s.id, s.revision, signal);
                              if (result.contextKey !== correctionContextKey(meeting.segments, index))
                                throw new Error("Refresh the passage to review the latest nearby speech.");
                              return result;
                            }}
                            apply={apply}/> : undefined}
                        disabled={locked || meeting.status !== "open"}
                        onSave={(updated) =>
                          send({ type: "segments", segments: [updated] })
                        }
                      />
                    ))}
                  </details>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = new FormData(e.currentTarget);
                      const time = Number(data.get("time"));
                      send({
                        type: "segments",
                        segments: [
                          {
                            id: crypto.randomUUID(),
                            revision: 1,
                            time,
                            end: time,
                            text: String(data.get("text") ?? ""),
                            speaker: String(data.get("speaker") ?? "") || null,
                          },
                        ],
                      });
                    }}
                  >
                    <label>
                      Add transcript passage
                      <textarea name="text" required maxLength={2000} />
                    </label>
                    <div className="saved-actions">
                      <label>
                        Time (seconds)
                        <input
                          name="time"
                          type="number"
                          min="0"
                          max="7200"
                          step="0.01"
                          defaultValue="0"
                          required
                        />
                      </label>
                      <label>
                        Speaker
                        <input name="speaker" maxLength={160} />
                      </label>
                      <button aria-description="Append the entered passage to the saved transcript." disabled={locked || meeting.status !== "open"}>
                        Save passage
                      </button>
                    </div>
                  </form>
                </section>
              )}
              <section id="help-history" tabIndex={-1} className="saved-card">
                <h2>Related meeting history</h2>
                {session.meetingId ? (
                  <p>
                    This embedded session is limited to this meeting. Open your
                    organization workspace to view history.
                  </p>
                ) : !meeting.series ? (
                  <p>Set a series or project below to connect meetings.</p>
                ) : (
                  <>
                    <button aria-description="Reload meetings in this series."
                      onClick={() =>
                        run(async () => setMeetings(await client.list()))
                      }
                    >
                      Refresh history
                    </button>
                    {sameSeries.map((m) => (
                      <article key={m.id}>
                        <button aria-description="Open the selected meeting from this series."
                          disabled={saving || !!draft}
                          onClick={() => open(m.id)}
                        >
                          {m.title}
                        </button>
                        <ul>
                          {m.decisions.map((d) => (
                            <li key={d.id}>
                              {d.kind}
                              {d.kind === "question"
                                ? d.resolved
                                  ? " (resolved)"
                                  : " (open)"
                                : ""}
                              : {d.text}
                              {d.supersedes
                                ? " (replaces an earlier decision)"
                                : ""}
                              {d.confirmed ? "" : " (unconfirmed)"}
                            </li>
                          ))}
                          {m.tasks.map((t) => (
                            <li key={t.id}>
                              Task · {t.status}: {t.text}
                            </li>
                          ))}
                        </ul>
                      </article>
                    ))}
                  </>
                )}
              </section>
              {editable && (
                <details id="help-settings" tabIndex={-1} className="saved-card">
                  <summary>Meeting settings</summary>
                  <form
                    key={`${meeting.id}-${meeting.outputLanguage}-${meeting.translationLanguage}`}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const d = new FormData(e.currentTarget);
                      send({
                        type: "metadata",
                        title: String(d.get("title") ?? ""),
                        series: String(d.get("series") ?? ""),
                        outputLanguage: String(d.get("language") ?? ""),
                        translationLanguage: String(d.get("translation") ?? ""),
                      });
                    }}
                  >
                    <label>
                      Title
                      <input
                        name="title"
                        defaultValue={meeting.title}
                        maxLength={200}
                        required
                      />
                    </label>
                    <label>
                      Series / project
                      <input
                        name="series"
                        defaultValue={meeting.series}
                        maxLength={100}
                      />
                    </label>
                    <label>
                      Map and summary language
                      <input
                        name="language"
                        defaultValue={meeting.outputLanguage}
                        maxLength={60}
                      />
                    </label>
                    <label>
                      Transcript translation language (blank for original)
                      <input
                        name="translation"
                        defaultValue={meeting.translationLanguage}
                        maxLength={60}
                      />
                    </label>
                    <button aria-description="Apply the selected meeting settings." disabled={locked}>Save settings</button>
                  </form>
                </details>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
