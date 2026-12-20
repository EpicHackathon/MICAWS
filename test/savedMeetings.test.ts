import { reserveDatabaseSlot, GeminiCapacityError } from "../server/geminiBudget.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newDb } from "pg-mem";
import pg from "pg";
import {
  newMeeting,
  applyCommand,
  searchTranscript,
} from "../src/shared/savedMeeting.js";
import { MeetingStore } from "../server/store.js";
import { createAuth, authorize } from "../server/auth.js";
import { createApp } from "../server/http.js";
import { createProvider, validateIntelligence } from "../server/provider.js";
import { createMicawsClient } from "../sdk/client.js";
import { draftVault } from "../src/services/recoveryDraft.js";

const input = () => ({
  id: randomUUID(),
  title: "Launch planning",
  series: "Launch",
});
const segment = (
  id = "s1",
  revision = 1,
  text = "We agreed to launch on Friday.",
  time = 0,
) => ({ id, revision, time, end: time + 5, speaker: "Alex", text });
const citation = (s) => ({
  segmentId: s.id,
  revision: s.revision,
  quote: s.text,
});
const root = {
  id: "launch",
  label: "Launch",
  summary: "Launch Friday.",
  parentId: null,
  importance: 5,
};
const state = { nodes: [root], edges: [], actionItems: [] };
const command = (segments) => ({ type: "segments", segments });
const env = {
  SESSION_SECRET: "x".repeat(48),
  SERVICE_CREDENTIALS: JSON.stringify([
    { org: "a", key: "a".repeat(40) },
    { org: "b", key: "b".repeat(40) },
  ]),
  AI_PROVIDER: "mock",
  APP_ORIGIN: "http://localhost",
  EMBED_ORIGINS: "https://partner.example",
};
async function fixture(t) {
  let pool;
  if (process.env.MICAWS_TEST_DATABASE_URL) {
    const admin = new pg.Pool({
      connectionString: process.env.MICAWS_TEST_DATABASE_URL,
    });
    const schema = `micaws_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new pg.Pool({
      connectionString: process.env.MICAWS_TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
  } else {
    const adapter = newDb().adapters.createPg();
    pool = new adapter.Pool();
    t.after(() => pool.end());
  }
  const store = new MeetingStore(pool);
  await store.migrate();
  return store;
}

test("segment IDs/revisions deduplicate retries, reject conflicting corrections, and sort late arrivals", () => {
  let m = newMeeting(input());
  m = applyCommand(
    m,
    command([segment("later", 1, "Later", 20), segment()]),
  ).meeting;
  assert.deepEqual(
    m.segments.map((s) => s.id),
    ["s1", "later"],
  );
  assert.equal(applyCommand(m, command([segment()])).changed, false);
  assert.throws(
    () => applyCommand(m, command([segment("s1", 1, "Different")])),
    { status: 409 },
  );
  m = applyCommand(
    m,
    command([segment("s1", 2, "We agreed to launch on Monday.")]),
  ).meeting;
  assert.equal(applyCommand(m, command([segment()])).changed, false);
  assert.match(m.segments[0].text, /Monday/);
});

test("corrections invalidate quotes, summaries, suggestions and translations but preserve manual edits", () => {
  let m = applyCommand(newMeeting(input()), command([segment()])).meeting;
  m = applyCommand(m, { type: "edit", state }).meeting;
  m.evidence = { "node:launch": [citation(m.segments[0])] };
  m.summary = [{ text: "Friday", citations: [citation(m.segments[0])] }];
  m.translations = { s1: { revision: 1, text: "Viernes" } };
  m.decisions = [
    { id: "confirmed", confirmed: true, citations: [citation(m.segments[0])] },
    { id: "suggested", confirmed: false },
  ];
  m = applyCommand(m, command([segment("s1", 2, "Monday instead.")])).meeting;
  assert.deepEqual(m.state, state);
  assert.deepEqual(m.lockedIds, ["launch"]);
  assert.deepEqual(m.summary, []);
  assert.deepEqual(m.evidence["node:launch"], []);
  assert.deepEqual(m.translations, {});
  assert.equal(m.decisions.length, 1);
  assert.deepEqual(m.decisions[0].citations, []);
});

test("evidence validation rejects invented quotes and missing generated sources", () => {
  const m = applyCommand(newMeeting(input()), command([segment()])).meeting;
  const raw = {
    state,
    evidence: [{ target: "node:launch", citations: [citation(segment())] }],
    summary: [],
    decisions: [],
  };
  assert.equal(validateIntelligence(raw, m).state.nodes.length, 1);
  assert.throws(() => validateIntelligence({ ...raw, evidence: [] }, m), {
    status: 502,
  });
  assert.throws(
    () =>
      validateIntelligence(
        {
          ...raw,
          evidence: [
            {
              target: "node:launch",
              citations: [{ ...citation(segment()), quote: "Never spoken" }],
            },
          ],
        },
        m,
      ),
    { status: 502 },
  );
  const manual = applyCommand(m, { type: "edit", state }).meeting;
  assert.throws(
    () =>
      validateIntelligence(
        { ...raw, state: { ...state, nodes: [{ ...root, label: "Changed" }] } },
        manual,
      ),
    { status: 502 },
  );
});

test("search is transcript-scoped, handles Unicode and never manufactures an answer", () => {
  const m = applyCommand(
    newMeeting(input()),
    command([segment(), segment("es", 1, "La reunión será mañana.", 10)]),
  ).meeting;
  assert.equal(searchTranscript(m, "mañana")[0].id, "es");
  assert.deepEqual(searchTranscript(m, "notpresent"), []);
});

test("browser sessions expire, reject tampering, and cannot cross meeting/role boundaries", () => {
  const auth = createAuth(env);
  const id = randomUUID();
  const token = auth.issue(
    { org: "a", service: true },
    { meetingId: id, role: "viewer" },
  ).token;
  const claims = auth.read(`Bearer ${token}`);
  assert.throws(() => authorize(claims, randomUUID()), { status: 403 });
  assert.throws(() => authorize(claims, id, true), { status: 403 });
  assert.throws(() => auth.issue(claims), { status: 403 });
  assert.throws(() => auth.read(`Bearer ${token}x`), { status: 401 });
  const now = Date.now;
  Date.now = () => now() + 1000000;
  try {
    assert.throws(() => auth.read(`Bearer ${token}`), { status: 401 });
  } finally {
    Date.now = now;
  }
});

test("encrypted pending changes recover after reload without plaintext or cross-meeting access", async () => {
  const entries = new Map();
  const storage = {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i],
    getItem: (k) => entries.get(k),
    setItem: (k, v) => entries.set(k, v),
    removeItem: (k) => entries.delete(k),
  };
  const auth = createAuth(env);
  const p = { org: "a", role: "editor" };
  const id = randomUUID();
  const key = auth.recoveryKey(p, id);
  const vault = await draftVault(key, storage);
  const pending = { key: randomUUID(), revision: 1, command: command([segment()]) };
  await vault.save(id, pending);
  assert.ok(![...entries.values()][0].includes("Friday"));
  assert.deepEqual(await (await draftVault(key, storage)).read(id), pending);
  await assert.rejects(
    (await draftVault(auth.recoveryKey({ ...p, org: "b" }, id), storage)).read(
      id,
    ),
  );
  const secondTab = await draftVault(key, storage);
  const second = { ...pending, key: randomUUID() };
  await secondTab.save(id, second);
  vault.clear(id, pending.key);
  assert.deepEqual(await secondTab.read(id), second, "Finishing A preserves B");
  const previous = entries.get(`micaws-draft:${id}:${second.key}`);
  secondTab.clear(id, second.key);
  entries.set(`micaws-draft:${id}`, previous);
  assert.deepEqual(await vault.read(id), second, "Legacy draft can be recovered");
  vault.clear(id, second.key);
  assert.equal(await vault.read(id), null);
});

test("PostgreSQL repository persists revisions, queues work and isolates organizations", async (t) => {
  const store = await fixture(t);
  let m = await store.create("a", input());
  await assert.rejects(store.get("b", m.id), { status: 404 });
  m = await store.command("a", m.id, 0, command([segment()]));
  assert.equal(m.revision, 1);
  const reopened = new MeetingStore(store.pool);
  assert.equal(
    (await reopened.get("a", m.id)).segments[0].text,
    segment().text,
  );
  await assert.rejects(store.command("a", m.id, 0, { type: "finish" }), {
    status: 409,
  });
  assert.equal((await store.events("a", m.id, 0)).length, 1);
  assert.equal((await store.pool.query("SELECT * FROM jobs")).rows.length, 1);
  await store.remove("a", m.id);
  assert.equal((await store.pool.query("SELECT * FROM jobs")).rows.length, 0);
  assert.equal(
    (await store.pool.query("SELECT * FROM meeting_events")).rows.length,
    0,
  );
});

test("worker rejects stale corrections and expired leases, but commits an unchanged prefix during continuous arrivals", async (t) => {
  const store = await fixture(t);
  let m = await store.create("a", input());
  m = await store.command("a", m.id, 0, command([segment()]));
  const job = { org: "a", meeting_id: m.id, lease: "test" };
  await store.pool.query("UPDATE jobs SET lease=$1", ["test"]);
  const snapshot = m;
  m = await store.command(
    "a",
    m.id,
    m.revision,
    command([segment("s2", 1, "Next item", 10)]),
  );
  await store.finish(job, snapshot, {
    state,
    summary: [],
    evidence: {},
    decisions: [],
    translations: {},
  });
  m = await store.get("a", m.id);
  assert.equal(m.state.nodes[0].id, "launch");
  assert.equal(m.processing, "queued");
  const beforeCorrection = m;
  await store.pool.query("UPDATE jobs SET lease=$1", ["test"]);
  m = await store.command(
    "a",
    m.id,
    m.revision,
    command([segment("s1", 2, "Corrected launch date")]),
  );
  await store.finish(job, beforeCorrection, {
    state: { nodes: [], edges: [], actionItems: [] },
  });
  assert.deepEqual((await store.get("a", m.id)).state, state);
  await store.finish({ ...job, lease: "expired" }, m, {
    state: { nodes: [], edges: [], actionItems: [] },
  });
  assert.deepEqual((await store.get("a", m.id)).state, state);
});

test("recording deletion is queued durably and drained by cleanup", async (t) => {
  const store = await fixture(t);
  const m = await store.create("a", input());
  await store.setRecording("a", m.id, 0, {
    key: "private/test.wav",
    size: 44,
    type: "audio/wav",
    offset: 0,
  });
  await store.remove("a", m.id);
  assert.equal(
    (await store.pool.query("SELECT * FROM object_cleanup")).rows.length,
    1,
  );
  const removed = [];
  await store.sweep({ remove: async (key) => removed.push(key) });
  assert.deepEqual(removed, ["private/test.wav"]);
  assert.equal(
    (await store.pool.query("SELECT * FROM object_cleanup")).rows.length,
    0,
  );
});

test("lost command responses can be replayed after restart without duplicate edits", async (t) => {
  const store = await fixture(t);
  const m = await store.create("a", input());
  const key = randomUUID();
  const edit = { type: "edit", state };
  const saved = await store.command("a", m.id, 0, edit, key);
  const restarted = new MeetingStore(store.pool);
  const replay = await restarted.command("a", m.id, 0, edit, key);
  assert.equal(replay.revision, saved.revision);
  await assert.rejects(
    restarted.command("a", m.id, saved.revision, { type: "finish" }, key),
    { status: 409 },
  );
});

test("retries preserve input and stop after a bounded number of provider failures", async (t) => {
  const store = await fixture(t);
  let m = await store.create("a", input());
  m = await store.command("a", m.id, 0, command([segment()]));
  const job = { org: "a", meeting_id: m.id, lease: "retry" };
  for (let i = 0; i < 5; i++) {
    await store.pool.query("UPDATE jobs SET lease=$1", [job.lease]);
    await store.finish(job, m, null, true);
    m = await store.get("a", m.id);
  }
  assert.equal(m.processing, "failed");
  assert.equal(m.segments.length, 1);
  assert.equal((await store.pool.query("SELECT * FROM jobs")).rows.length, 0);
  m = await store.command("a", m.id, m.revision, { type: "retry" });
  assert.equal(m.processing, "queued");
});

test("retention expires access and removes saved data from active storage", async (t) => {
  const store = await fixture(t);
  const m = await store.create("a", input());
  await store.pool.query("UPDATE meetings SET expires_at=$1", [new Date(0)]);
  await assert.rejects(store.get("a", m.id), { status: 404 });
  assert.deepEqual(await store.list("a"), []);
  await store.sweep(null);
  assert.equal(
    (await store.pool.query("SELECT * FROM meetings")).rows.length,
    0,
  );
});

test("authenticated HTTP integration covers create, corrected ingest, readonly access, history, origin denial and deletion", async (t) => {
  const store = await fixture(t);
  const auth = createAuth(env);
  const server = http.createServer(
    createApp({
      store,
      auth,
      provider: createProvider(env),
      objects: null,
      env,
    }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const backend = createMicawsClient({ baseUrl, token: "a".repeat(40) });
  let m = await backend.create(input());
  const session = await backend.issueSession(m.id, "editor");
  const client = createMicawsClient({ baseUrl, token: session.token });
  m = await client.command(m.id, 0, command([segment()]));
  m = await client.command(
    m.id,
    m.revision,
    command([segment("s1", 2, "We agreed on Monday.")]),
  );
  assert.equal((await client.search(m.id, "Monday")).length, 1);
  assert.equal(m.originalPassages?.[0].text, segment().text);
  await assert.rejects(client.suggestCorrection(m.id, "s1", 1), {status:409});
  await assert.rejects(client.suggestCorrection(m.id, "s1", 2), {status:503});
  const readSession = await backend.issueSession(m.id, "viewer");
  await assert.rejects(createMicawsClient({baseUrl, token:readSession.token}).suggestCorrection(m.id, "s1", 2), {status:403});
  const preflight = await fetch(`${baseUrl}/api/v1/meetings/${m.id}/commands`, {
    method: "OPTIONS",
    headers: { Origin: env.EMBED_ORIGINS },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), env.EMBED_ORIGINS);

  const events = await fetch(`${baseUrl}/api/v1/meetings/${m.id}/events`, {
    headers: { Authorization: `Bearer ${session.token}` },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(events.status, 200);
  assert.match(events.headers.get("content-type"), /^text\/event-stream/);
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  let data = "";
  try {
    while (!data.includes(`data: {"revision":${m.revision}}\n\n`)) {
      const { done, value } = await reader.read();
      assert.equal(done, false, "Stream closed before sending the current revision");
      data += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }

  await assert.rejects(client.list(), { status: 403 });
  const viewer = createMicawsClient({
    baseUrl,
    token: (await backend.issueSession(m.id)).token,
  });
  await assert.rejects(viewer.command(m.id, m.revision, { type: "finish" }), {
    status: 403,
  });
  await assert.rejects(
    createMicawsClient({ baseUrl, token: "b".repeat(40) }).get(m.id),
    { status: 404 },
  );
  const response = await fetch(`${baseUrl}/api/v1/meetings`, {
    headers: {
      Origin: "https://attacker.example",
      Authorization: "Bearer " + "a".repeat(40),
    },
  });
  assert.equal(response.status, 403);
  await assert.rejects(client.ask(m.id, "When?"), { status: 503 });
  const second = await backend.create({ ...input(), title: "Follow up" });
  assert.equal((await backend.list()).length, 2);
  assert.equal(second.series, m.series);
  await client.remove(m.id);
  await assert.rejects(client.get(m.id), { status: 404 });
});

test("combined Express mode serves both workspaces and keeps saved routes authenticated", async (t) => {
  const store = await fixture(t);
  const staticDir = await mkdtemp(join(tmpdir(), "micaws-express-"));
  t.after(() => rm(staticDir, { recursive: true, force: true }));
  await writeFile(join(staticDir, "index.html"), '<div id="root"></div>');
  const server = http.createServer(createApp({
    store,
    auth: createAuth(env),
    provider: createProvider(env),
    objects: null,
    env: { ...env, ENABLE_LIVE_WORKSPACE: "true" },
    staticDir,
  }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  for (const path of ["/", "/workspace"]) {
    const page = await fetch(baseUrl + path, { redirect: "manual" });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="root"/);
  }
  const summaryRequest = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ segments: [], state }),
  };
  const summary = await fetch(baseUrl + "/api/summary", summaryRequest);
  assert.equal(summary.status, 200);
  assert.match((await summary.json()).overview, /Launch/);
  const embedded = await fetch(baseUrl + "/api/summary", {
    ...summaryRequest,
    headers: { ...summaryRequest.headers, Origin: env.EMBED_ORIGINS },
  });
  assert.equal(embedded.status, 403);
  assert.equal((await fetch(baseUrl + "/api/v1/meetings")).status, 401);
});

test(
  "real PostgreSQL lease claiming is exclusive and expired work is recoverable",
  { skip: !process.env.MICAWS_TEST_DATABASE_URL },
  async (t) => {
    const store = await fixture(t);
    let m = await store.create("a", input());
    await store.command("a", m.id, m.revision, command([segment()]));
    const claims = await Promise.all([store.claim(), store.claim()]);
    assert.equal(claims.filter(Boolean).length, 1);
    await store.pool.query(
      "UPDATE jobs SET lease_until=now()-interval '1 minute'",
    );
    const next = await store.claim();
    assert.notEqual(next.lease, claims.find(Boolean).lease);
    const snapshot = await store.get("a", m.id);
    await store.finish(next, snapshot, null, "capacity");
    const deferred = await store.pool.query("SELECT attempts, lease, available_at > now() AS waiting FROM jobs");
    assert.deepEqual(deferred.rows, [{attempts:0, lease:null, waiting:true}]);
    assert.equal((await store.get("a", m.id)).processing, "retrying");
  },
);


test("provider answers require current quotes and human evidence overrides generated references", async t => {
  const meeting = applyCommand(newMeeting(input()), command([segment(), segment("s2", 1, "A second source.", 10)])).meeting;
  const manual = [citation(meeting.segments[1])];
  meeting.evidence = { "node:launch": manual };
  meeting.lockedEvidenceTargets = ["node:launch"];
  const validated = validateIntelligence({ state, evidence: [{target:"node:launch", citations:[citation(meeting.segments[0])]}], summary:[], decisions:[] }, meeting);
  assert.deepEqual(validated.evidence["node:launch"], manual);
  let output = { answer:"Friday", citations:[citation(meeting.segments[0])] };
  t.mock.method(globalThis, "fetch", async () => Response.json({message:{content:JSON.stringify(output)}}));
  let calls = 0;
  const provider = createProvider({AI_PROVIDER:"ollama"}, async () => { calls++; });
  assert.equal((await provider.ask("a", meeting, "When?")).answer, "Friday");
  output = {answer:"An unsupported answer",citations:[]};
  assert.match((await provider.ask("a", meeting, "Unknown?")).answer, /not contain enough evidence/);
  output = {answer:"Wrong",citations:[{...citation(meeting.segments[0]),revision:99}]};
  await assert.rejects(provider.ask("a", meeting, "When?"), {status:502});
  assert.equal(calls,3);
});


test("reserved object keys cannot become transcript or task identifiers", () => {
  const m = newMeeting(input());
  assert.throws(() => applyCommand(m, command([segment("__proto__")])));
  assert.throws(() => applyCommand(m, {type:"edit", state:{...state,actionItems:[{id:"constructor",text:"Bad identifier"}]}}));
});

 test("duplicate segments remain idempotent after a database round trip", async (t) => {
  const store = await fixture(t);
  let m = await store.create("a", input());
  m = await store.command("a", m.id, 0, command([segment()]));
  const saved = await store.get("a", m.id);
  const repeated = await store.command("a", m.id, saved.revision, command([segment()]));
  assert.equal(repeated.revision, saved.revision);
  assert.deepEqual(repeated.segments, saved.segments);
});

test("independent connections share Gemini slots across restarts", {skip: !process.env.MICAWS_TEST_DATABASE_URL}, async t => {
  const store = await fixture(t);
  const results = await Promise.allSettled(Array.from({length: 20}, () => reserveDatabaseSlot(store.pool, 15)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 15);
  assert.ok(results.every(r => r.status === "fulfilled" || r.reason instanceof GeminiCapacityError));
  const other = new pg.Pool(store.pool.options);
  try {
    await assert.rejects(reserveDatabaseSlot(other, 15), GeminiCapacityError);
    await store.pool.query("UPDATE gemini_dispatch SET started = now() - interval '61 seconds'");
    await reserveDatabaseSlot(other, 15);
  } finally { await other.end(); }
});

test("correction review uses nearby speech and keeps the first available wording after repeated revisions", async t => {
  const passages = Array.from({length:7}, (_,i) => segment("s"+i, 1, i===3 ? "We need a cash layer." : "Context "+i, i));
  const meeting = applyCommand(newMeeting(input()), command(passages)).meeting;
  const patch = {heard:"cash", replacement:"cache"};
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.deepEqual(payload, {before:["Context 1","Context 2"],target:passages[3].text,after:["Context 4","Context 5"]});
    return Response.json({message:{content:JSON.stringify(patch)}});
  });
  const provider = createProvider({AI_PROVIDER:"ollama"});
  const proposal = await provider.suggestCorrection("test", meeting, "s3");
  assert.equal(proposal.suggestion, "We need a cache layer.");
  assert.equal(meeting.segments[3].revision, 1);
  const corrected = applyCommand(meeting, command([{...passages[3], revision:2, text:proposal.suggestion}]));
  assert.equal(corrected.reprocess, true);
  assert.equal(corrected.meeting.lastCorrectionVersion, corrected.meeting.inputVersion);
  const restored = applyCommand(corrected.meeting, command([{...passages[3],revision:3}])).meeting;
  assert.deepEqual(restored.originalPassages, [passages[3]]);
  assert.equal(restored.segments[3].revision, 3);
  patch.heard = "unspoken";
  assert.equal((await provider.suggestCorrection("test",meeting,"s3")).suggestion,null);
});
test("correction endpoint discards stale nearby evidence and accepts unrelated appends", async t => {
  const store = await fixture(t);
  const provider = createProvider(env);
  let began;
  let finish;
  provider.suggestCorrection = async (_org, meeting, id) => {
    began();
    await new Promise(resolve => {finish=resolve;});
    return {suggestion:"Reviewed wording",revision:meeting.segments.find(s=>s.id===id).revision};
  };
  const server = http.createServer(createApp({store, auth:createAuth(env), provider, objects:null, env}));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const client = createMicawsClient({baseUrl:"http://127.0.0.1:"+server.address().port,token:"a".repeat(40)});
  let meeting = await client.create(input());
  const lines = Array.from({length:5}, (_,i)=>segment("line"+i,1,"Line "+i,i));
  meeting = await client.command(meeting.id,meeting.revision,command(lines));
  let started = new Promise(resolve => {began=resolve;});
  const obsolete = client.suggestCorrection(meeting.id,"line1",1);
  await started;
  meeting = await client.command(meeting.id,meeting.revision,command([{...lines[2],revision:2,text:"Changed neighbor"}]));
  finish();
  await assert.rejects(obsolete,{status:409});
  started = new Promise(resolve => {began=resolve;});
  const valid = client.suggestCorrection(meeting.id,"line1",1);
  await started;
  meeting = await client.command(meeting.id,meeting.revision,command([segment("late",1,"Later topic",12)]));
  finish();
  const result = await valid;
  assert.equal(result.suggestion,"Reviewed wording");
  assert.ok(result.contextKey.includes("line2"));
  assert.equal((await client.get(meeting.id)).revision, meeting.revision);
});
test("protected sources retain a review flag through reassessment until explicitly acknowledged", () => {
  const source=segment();
  let m=applyCommand(newMeeting(input()),command([source])).meeting;
  const other=segment("other",1,"Unrelated discussion.",20);
  m=applyCommand(m,command([other])).meeting;
  m.summary=[{text:"Superseded",citations:[citation(source)]},{text:"Still supported",citations:[citation(other)]}];
  m.lockedIds=["kept"];
  m.lockedTaskIds=["task"];
  m.evidence={"node:kept":[citation(source)],"task:task":[citation(source)],"node:generated":[citation(source)]};
  m.decisions=[{id:"d",text:"Launch",kind:"decision",confirmed:true,supersedes:null,citations:[citation(source)]}];
  m=applyCommand(m,command([{...source,revision:2,text:"Launch postponed."}])).meeting;
  assert.deepEqual(m.correctionReviews,{"node:kept":["s1"],"task:task":["s1"],"decision:d":["s1"]});
  assert.deepEqual(m.summary.map(p=>p.text),["Still supported"]);
  assert.equal(m.decisions[0].text,"Launch");
  assert.deepEqual(m.decisions[0].citations,[]);
  const review=applyCommand(m,{type:"acknowledgeCorrection",target:"node:kept"});
  assert.equal(review.reprocess,false);
  assert.deepEqual(review.meeting.correctionReviews,{"task:task":["s1"],"decision:d":["s1"]});
});
