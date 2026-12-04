/** Isolated PostgreSQL + mock-provider benchmark. Run with Node 22 and Docker. */
import assert from "node:assert/strict";
import { waitForLoadMinute } from "./loadTiming.js";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createMicawsClient } from "../sdk/client.js";

const cancellation = new AbortController();
const stop = () => cancellation.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
const sleep = (ms: number) =>
  delay(ms, undefined, { signal: cancellation.signal });

const paced = process.argv.includes("--real-time");
const rounds = 120;
const meetings = 10;
const secret = () => randomBytes(32).toString("hex");
const dbPassword = secret();
const token = secret();
const docker = (...args: string[]) =>
  execFileSync("docker", args, { encoding: "utf8", timeout: 60000 }).trim();
const container = docker(
  "run",
  "--rm",
  "-d",
  "-e",
  `POSTGRES_PASSWORD=${dbPassword}`,
  "-p",
  "127.0.0.1::5432",
  "postgres:17-alpine",
);
let benchmarkFailed = false;
try {
  const dbPort = docker("port", container, "5432/tcp").split(":").at(-1);
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  const baseUrl = `http://127.0.0.1:${port}`;
  // Forward only OS runtime settings. Provider keys and storage endpoints are unnecessary.
  const runtimeEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      ["PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE"].includes(
        key.toUpperCase(),
      ),
    ),
  );
  const env = {
    ...runtimeEnv,
    PORT: String(port),
    APP_ORIGIN: baseUrl,
    AI_PROVIDER: "mock",
    WORKER_CONCURRENCY: "2",
    SESSION_SECRET: secret(),
    SERVICE_CREDENTIALS: JSON.stringify([{ org: "bench", key: token }]),
    DATABASE_URL: `postgres://postgres:${dbPassword}@127.0.0.1:${dbPort}/postgres`,
  };
  // pg_isready can succeed on the temporary initialization socket. Probe the final TCP server.
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      docker(
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
      );
      ready = true;
      break;
    } catch {
      await sleep(500);
    }
  }
  assert.ok(ready, "PostgreSQL startup timed out");
  const server = spawn(
    process.execPath,
    ["--import", "tsx", "server/main.ts"],
    { env, stdio: ["ignore", "ignore", "inherit"] },
  );
  const closed = once(server, "close");
  try {
    let requests = 0;
    let nextReadSlot = 0;
    const client = createMicawsClient({
      baseUrl,
      token,
      fetchImpl: async (url, init) => {
        // Space polling reads across meetings while preserving simultaneous writes.
        if (!init?.method || init.method === "GET") {
          const slot = Math.max(performance.now(), nextReadSlot);
          nextReadSlot = slot + 85;
          await sleep(Math.max(0, slot - performance.now()));
        }
        requests++;
        return fetch(url, {
          ...init,
          signal: AbortSignal.any([
            cancellation.signal,
            init?.signal ?? AbortSignal.timeout(15000),
          ]),
        });
      },
    });
    for (let i = 0; i < 60; i++) {
      assert.equal(server.exitCode, null, "Benchmark API exited at startup");
      try {
        await client.list();
        break;
      } catch {
        await sleep(500);
      }
    }
    const saved = await Promise.all(
      Array.from({ length: meetings }, (_, i) =>
        client.create({ title: `Load fixture ${i}` }),
      ),
    );
    const elapsed: number[] = [];
    const corrections: number[] = [];
    const start = performance.now();
    const wallStart = Date.now();
    for (let round = 0; round < rounds; round++) {
      if (paced) await waitForLoadMinute(wallStart, round, sleep);
      await Promise.all(
        saved.map(async (meeting, i) => {
          const id = `minute-${round}`;
          const segment = {
            id,
            revision: 1,
            time: round * 60,
            end: (round + 1) * 60,
            speaker: "Fixture",
            text: `Meeting ${i}, minute ${round}: the agreed quantity is ten.`,
          };
          for (const correction of round % 10 === 9 ? [false, true] : [false]) {
            if (correction) {
              segment.revision++;
              segment.text = segment.text.replace("ten.", "twelve.");
            }
            const began = performance.now();
            await client.command(meeting.id, meeting.revision, {
              type: "segments",
              segments: [segment],
            });
            do {
              meeting = await client.get(meeting.id);
              assert.notEqual(meeting.processing, "failed");
              if (meeting.processing === "idle") break;
              assert.ok(
                performance.now() - began < 60_000,
                "Processing timed out",
              );
              await sleep(250);
            } while (true);
            const latency = performance.now() - began;
            assert.equal(meeting.segments.length, round + 1);
            assert.ok(
              meeting.state.nodes.some((n) => n.summary === segment.text),
            );
            assert.ok(
              meeting.summary.some(
                (p) =>
                  p.text === segment.text &&
                  p.citations.some(
                    (c) =>
                      c.segmentId === id &&
                      c.revision === segment.revision &&
                      c.quote === segment.text,
                  ),
              ),
            );
            (correction ? corrections : elapsed).push(latency);
            saved[i] = meeting;
          }
        }),
      );
      if ((round + 1) % 20 === 0)
        console.error("Completed transcript minute", round + 1);
    }
    if (paced) await waitForLoadMinute(wallStart, rounds, sleep);
    const stats = (samples: number[]) => ({
      count: samples.length,
      p95Ms: Math.round(
        samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1],
      ),
      maxMs: Math.round(samples.at(-1)!),
    });
    console.log(
      JSON.stringify({
        paced,
        meetings,
        minutesOfTranscript: rounds,
        wallSeconds: Math.round((performance.now() - start) / 1000),
        requests,
        databaseBytes: Number(
          docker(
            "exec",
            container,
            "psql",
            "-U",
            "postgres",
            "-Atc",
            "SELECT pg_database_size(current_database())",
          ),
        ),
        append: stats(elapsed),
        correction: stats(corrections),
      }),
    );
  } finally {
    if (server.exitCode === null) server.kill();
    await closed;
  }
} catch (error) {
  benchmarkFailed = true;
  throw error;
} finally {
  try {
    docker("stop", container);
  } catch (cleanupError) {
    console.error(`Check cleanup of benchmark container ${container}.`);
    if (!benchmarkFailed) throw cleanupError;
  }
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
