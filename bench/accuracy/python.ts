/** Running the suite's Python: each scorer and each peer tool is a small uv
 *  project under `bench/accuracy/` -- a `pyproject.toml` naming what it needs and a
 *  `uv.lock` pinning every package under that -- with an environment of
 *  its own in the cache, since their pins disagree. uv makes the
 *  environment from the lock on first use and leaves it alone after.
 *
 *  Two kinds of run, kept apart. `setUp` downloads what a project needs and
 *  has the network, and is never given a document. `python` and
 *  `pythonBeside` are given the documents, and run in the box (`box.ts`). */

import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { boxed, type Allowed } from "./box.ts";
import { envDir } from "./cache.ts";
import type { Benchmark } from "./manifest.ts";

const BENCH = fileURLToPath(new URL(".", import.meta.url));

/** What `ran` printed, or everything it had to say when it failed. */
function said(ran: SpawnSyncReturns<string>, what: string, show: boolean) {
  if (ran.error) throw ran.error;
  if (ran.status !== 0)
    throw new Error(
      `${what} ended with ${ran.status}` +
        (show
          ? ""
          : `:\n${ran.stdout.slice(-2000)}\n${ran.stderr.slice(-2000)}`),
    );
  return show ? "" : ran.stdout;
}

const made = new Set<string>();
/** `project`'s environment, as its lock has it: made, or seen to be right,
 *  once a process. */
function environment(project: string) {
  if (made.has(project)) return;
  const first = !existsSync(join(envDir(project), "pyvenv.cfg"));
  const ran = spawnSync(
    "uv",
    ["sync", "--project", `${BENCH}${project}`, "--frozen", "--inexact"],
    {
      env: {
        ...process.env,
        UV_PROJECT_ENVIRONMENT: envDir(project),
        // Python cannot leave its compiled files there from the box.
        ...(first ? { UV_COMPILE_BYTECODE: "1" } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 1 << 30,
    },
  );
  said(ran, `uv sync (bench/accuracy/${project})`, false);
  made.add(project);
}

/** `python <args>` in the environment of `bench/accuracy/<project>`, out of
 *  the box and with the network: for a package's own downloader and nothing
 *  else. Never give it a document, or what a tool made of one. */
export function setUp(
  project: string,
  args: string[],
  env: Record<string, string> = {},
) {
  environment(project);
  const ran = spawnSync(join(envDir(project), "bin", "python"), args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
    encoding: "utf8",
  });
  said(ran, `python ${args.join(" ")} (bench/accuracy/${project})`, true);
}

/** `python <args>` in the environment of `bench/accuracy/<project>`, in the
 *  box. What it prints is returned and its progress bars are dropped -- or,
 *  with `show`, both go to the terminal. One that fails says everything it
 *  had to say. */
export function python(
  project: string,
  args: string[],
  { show = false, ...allowed }: Allowed & { show?: boolean } = {},
): string {
  environment(project);
  const ran = spawnSync(...boxed(project, args, allowed), {
    stdio: show ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  return said(
    ran,
    `python ${args.join(" ")} (bench/accuracy/${project})`,
    show,
  );
}

/** `python`, for a run that may go on beside others: what it prints is
 *  the answer when it ends. */
export function pythonBeside(
  project: string,
  args: string[],
  allowed: Allowed = {},
): Promise<string> {
  environment(project);
  return new Promise((resolve, reject) => {
    const child = spawn(...boxed(project, args, allowed), {
      stdio: ["ignore", "pipe", "pipe"],
    });
    // Read as text, so a character cut in two by a chunk's end is whole.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err = (err + chunk).slice(-4000)));
    child.on("error", reject);
    child.on("exit", (status) =>
      status === 0
        ? resolve(out)
        : reject(
            new Error(
              `python ${args.join(" ")} (bench/accuracy/${project}) ended with ${status}:\n${out.slice(-2000)}\n${err}`,
            ),
          ),
    );
  });
}

/** The version of `pkg` installed in the environment of
 *  `bench/accuracy/<project>`, with the commit it was installed from when
 *  it came from a repository: "0.1.0 @ceab1548". */
export function installed(project: string, pkg: string): string {
  return python(project, [
    "-c",
    [
      "import importlib.metadata as m, json",
      `d = m.distribution(${JSON.stringify(pkg)})`,
      "url = json.loads(d.read_text('direct_url.json') or '{}')",
      "commit = url.get('vcs_info', {}).get('commit_id')",
      "print(d.version + (' @' + commit[:8] if commit else ''))",
    ].join("\n"),
  ]).trim();
}

const checked = new Map<string, string>();

/** The scorer of `b`, as the history names it, once its environment at
 *  `bench/accuracy/<project>` is seen to hold the version the manifest
 *  pins. Checked once a process. */
export function scorerOf(b: Benchmark, project: string): string {
  let name = checked.get(project);
  if (!name) {
    const version = installed(project, b.scorer.package);
    if (version !== b.scorer.version)
      throw new Error(
        `the scorer is ${b.scorer.package} ${version}, the manifest says ${b.scorer.version}: bring ${project}/pyproject.toml and manifest.ts together`,
      );
    checked.set(project, (name = `${b.scorer.package} ${version}`));
  }
  return name;
}
