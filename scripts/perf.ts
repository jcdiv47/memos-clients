#!/usr/bin/env bun
/**
 * What the app costs in use: runs `MemosNSH/tests/perf.tsx` under `--trace` and sums each scenario's work.
 *
 *   bun scripts/perf.ts                        # a table per platform
 *   bun scripts/perf.ts --against ../before    # compare with another checkout, the runs of both taking turns
 *   bun scripts/perf.ts --runs 5 --only macos
 *
 * `ops`, `mount`, `layouts` and `texts` depend on the app and the steps alone, so any change in them is real. `ms` (the
 * engine's turns) and `worst` (the longest one: a dropped frame past 16 ms, 8 on a 120 Hz screen) are medians over the
 * runs and vary with the machine, so a comparison runs both checkouts side by side; under 10% is noise.
 */

import { copyFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = resolve(import.meta.dir, "..");
/** Where a checkout runs the scenarios from: beside its app, where git and a plain `nsh test` don't look. */
const SCENARIOS = ".nsh/perf.test.tsx";
const PLATFORMS = ["ios", "macos", "web"];

type Work = { ops: number; mount: number; layouts: number; texts: number };
type Row = Work & { ms: number; worst: number };
type Report = Record<string, Row>;
/** Ms until a launch shows what the server has, at 100 ms a request, by scenario. */
type Net = Record<string, number>;

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args[at + 1];
};
const runs = Number(option("runs") ?? 3);
const only = option("only");
const platforms = only ? only.split(",") : PLATFORMS;

/** Each scenario's numbers in one run's trace. */
function parse(trace: string): { work: Report; net: Net } {
  const report: Report = {};
  const net: Net = {};
  let turns: number[] | null = null;
  for (const line of trace.split("\n")) {
    if (line.startsWith("@@begin ")) turns = [];
    const waited = /^@@net (\S+) (\d+)$/.exec(line);
    if (waited) net[waited[1]] = Number(waited[2]);
    const turn = /^perf turn: (\d+)µs/.exec(line);
    if (turn) turns?.push(Number(turn[1]) / 1000);
    const end = /^@@end (\S+) (\{.*\})$/.exec(line);
    if (end && turns) {
      const w = JSON.parse(end[2]);
      report[end[1]] = {
        ops: w.ops, mount: w.mountItems, layouts: w.layouts, texts: w.textMeasures,
        ms: turns.reduce((a, b) => a + b, 0), worst: Math.max(0, ...turns),
      };
      turns = null;
    }
  }
  return { work: report, net };
}

async function run(checkout: string, platform: string) {
  const child = Bun.spawn(["nsh", "test", SCENARIOS, "--trace", "--release", "--filter", platform], {
    cwd: join(checkout, "MemosNSH"), stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
  const timer = setTimeout(() => child.kill(), 120_000);
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  // The marks are the test's output, the trace the engine's: both in the order they were written on one stream.
  const trace = out.includes("perf turn") ? out : err;
  const failure = `${out}\n${err}`.split("\n").filter((l) => l.startsWith("✗")).length > 0
    ? `${out}\n${err}`.split("\n").slice(-12).map((l) => l.slice(0, 300))
    : [err.slice(-1200)];
  if (code !== 0) throw new Error(`${platform}: the benchmark failed\n${failure.join("\n").slice(0, 1200)}`);
  return parse(trace);
}

const median = (values: number[]) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The checkouts' numbers for `platforms`: a run of each platform at a time, so no run waits for a processor. */
async function measure(checkouts: string[]): Promise<{ work: Report; net: Net }[]> {
  const reports = checkouts.map(() => [] as { work: Report; net: Net }[]);
  for (let i = 0; i < runs; i += 1) {
    for (const [at, checkout] of checkouts.entries()) reports[at].push(...(await Promise.all(platforms.map((p) => run(checkout, p)))));
  }
  return reports.map((all) => {
    const work: Report = {};
    for (const name of new Set(all.flatMap((r) => Object.keys(r.work)))) {
      const rows = all.flatMap((r) => (r.work[name] ? [r.work[name]] : []));
      work[name] = { ...rows[0], ms: median(rows.map((r) => r.ms)), worst: median(rows.map((r) => r.worst)) };
    }
    const net: Net = {};
    for (const name of new Set(all.flatMap((r) => Object.keys(r.net)))) net[name] = median(all.flatMap((r) => (r.net[name] ? [r.net[name]] : [])));
    return { work, net };
  });
}

const against = option("against");
const checkouts = against ? [HERE, resolve(against)] : [HERE];
for (const checkout of checkouts) {
  if (!existsSync(join(checkout, "MemosNSH/.nsh"))) throw new Error(`Run \`nsh check\` in ${checkout}/MemosNSH first.`);
  // This checkout's scenarios for both, so both take the same steps.
  copyFileSync(join(HERE, "MemosNSH/tests/perf.tsx"), join(checkout, "MemosNSH", SCENARIOS));
}
const [now, before] = await measure(checkouts).finally(() => {
  for (const checkout of checkouts) rmSync(join(checkout, "MemosNSH", SCENARIOS), { force: true });
});
const cell = (value: number, was: number | undefined, digits = 0) => {
  const text = value.toFixed(digits);
  if (!was) return text;
  const change = Math.round(((value - was) / was) * 100);
  return change === 0 ? text : `${text} (${change > 0 ? "+" : ""}${change}%)`;
};
const columns = ["ops", "mount", "layouts", "texts", "ms", "worst"] as const;
console.log(["scenario".padEnd(20), ...columns.map((c) => c.padStart(15))].join(""));
for (const [name, row] of Object.entries(now.work)) {
  console.log([name.padEnd(20), ...columns.map((c) => cell(row[c], before?.work[name]?.[c], c === "ms" || c === "worst" ? 1 : 0).padStart(15))].join(""));
}
console.log("\nms until a launch has the server's memos, at 100 ms a request");
for (const [name, ms] of Object.entries(now.net)) console.log(`${name.padEnd(28)}${cell(ms, before?.net[name]).padStart(15)}`);
