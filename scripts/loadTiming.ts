/** Reject missed waves so a sleeping host cannot pass a sustained-load benchmark. */
export async function waitForLoadMinute(
  start: number,
  minute: number,
  sleep: (milliseconds: number) => Promise<void>,
  now = Date.now,
) {
  const due = start + minute * 60_000;
  const remaining = due - now();
  if (remaining > 60_000)
    throw new Error(
      "The wall clock moved backwards during the load benchmark.",
    );
  if (remaining > 0) await sleep(remaining);
  const lateness = now() - due;
  if (lateness < 0 || lateness >= 60_000)
    throw new Error(
      `Missed wall-clock checkpoint at minute ${minute}. Run on an uninterrupted host.`,
    );
}
