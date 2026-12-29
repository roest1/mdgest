/** The box the scorers and the peers run in.
 *
 *  A scorer or a peer is old on purpose: its packages stay at the versions
 *  its published results were made with, known holes and all. What it reads
 *  is PDFs strangers wrote, and markdown made from them. The data is pinned,
 *  so it cannot turn bad later, but a pin does not say it was good to begin
 *  with. So none of this code is trusted: bubblewrap gives each run a
 *  machine with no network, none of our environment variables, no home
 *  folder, and nothing it can write but the folder its answer goes in.
 *
 *  Without bubblewrap there is no run. Falling back to one outside the box
 *  would be the hole this closes. */

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE, envDir } from "./cache.ts";

const BENCH = fileURLToPath(new URL(".", import.meta.url));

/** Where Playwright keeps its browsers: olmOCR-bench's scorer renders
 *  formulas in one. */
const BROWSERS =
  process.env.PLAYWRIGHT_BROWSERS_PATH ||
  join(homedir(), ".cache", "ms-playwright");

/** What a run is given beyond the box every run gets. */
export interface Allowed {
  /** Folders of the cache it may write to. The rest is there to read. */
  write?: string[];
  /** Variables added to its environment, which is otherwise empty. */
  env?: Record<string, string>;
}

/** `/lib`, `/bin` and the like, as this system has them: links into `/usr`,
 *  or folders of their own. */
function root(): string[] {
  return ["/bin", "/sbin", "/lib", "/lib64"].flatMap((path) => {
    const at = lstatSync(path, { throwIfNoEntry: false });
    if (!at) return [];
    return at.isSymbolicLink()
      ? ["--symlink", readlinkSync(path), path]
      : ["--ro-bind", path, path];
  });
}

/** The folder of the Python `project`'s environment was made from, which
 *  the environment only links to. */
function pythonOf(project: string): string {
  const cfg = readFileSync(join(envDir(project), "pyvenv.cfg"), "utf8");
  const home = /^home = (.+)$/m.exec(cfg)?.[1];
  if (!home) throw new Error(`${envDir(project)} names no Python`);
  return dirname(home);
}

let works = false;
/** Said once, and before anything is run: a missing or a forbidden
 *  bubblewrap otherwise reads as the scorer failing. */
function check() {
  if (works) return;
  const ran = spawnSync(
    "bwrap",
    ["--unshare-all", "--ro-bind", "/", "/", "true"],
    { encoding: "utf8" },
  );
  if (ran.error || ran.status !== 0)
    throw new Error(
      `the benchmarks run the scorers and peers in bubblewrap, which is not working here (${(ran.error?.message ?? ran.stderr).trim()}): install bubblewrap, on Linux, or run the benchmark from the Actions tab`,
    );
  works = true;
}

/** The command that runs `command <args>` in the box, with `readable` there
 *  to read beside the suite, the cache and the system's own `/usr`. */
function inBox(
  command: string,
  args: string[],
  readable: string[],
  { write = [], env = {} }: Allowed,
): [string, string[]] {
  check();
  const vars: Record<string, string> = {
    PATH: "/usr/bin:/bin",
    HOME: "/tmp",
    LANG: "C.UTF-8",
    ...env,
  };
  return [
    "bwrap",
    [
      // No network, and no sight of any process outside.
      "--unshare-all",
      "--die-with-parent",
      "--new-session",
      "--clearenv",
      "--ro-bind",
      "/usr",
      "/usr",
      ...root(),
      // The loader's cache, the fonts a browser draws with, and what
      // Debian's and Fedora's links under /usr/bin go through.
      ...["/etc/ld.so.cache", "/etc/fonts", "/etc/alternatives"].flatMap(
        (path) => ["--ro-bind-try", path, path],
      ),
      "--proc",
      "/proc",
      "--dev",
      "/dev",
      "--tmpfs",
      "/tmp",
      ...[BENCH, CACHE, ...readable].flatMap((path) => [
        "--ro-bind",
        path,
        path,
      ]),
      ...write.flatMap((path) => ["--bind", path, path]),
      ...Object.entries(vars).flatMap(([name, value]) => [
        "--setenv",
        name,
        value,
      ]),
      "--chdir",
      "/tmp",
      "--",
      command,
      ...args,
    ],
  ];
}

/** The command that runs `python <args>` in `project`'s environment, in the
 *  box. */
export function boxed(
  project: string,
  args: string[],
  { write, env }: Allowed = {},
): [string, string[]] {
  const bin = join(envDir(project), "bin");
  return inBox(
    join(bin, "python"),
    args,
    [pythonOf(project), ...(existsSync(BROWSERS) ? [BROWSERS] : [])],
    {
      write,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        PLAYWRIGHT_BROWSERS_PATH: BROWSERS,
        ...env,
      },
    },
  );
}

/** The command that runs `node <args>` in the box. */
export function boxedNode(
  args: string[],
  allowed: Allowed = {},
): [string, string[]] {
  // Asked of node itself: what PATH names may be a version manager's shim,
  // which looks for the real one in the home folder.
  const asked = spawnSync("node", ["-p", "process.execPath"], {
    encoding: "utf8",
  });
  if (asked.error) throw asked.error;
  if (asked.status !== 0) throw new Error(`node: ${asked.stderr.trim()}`);
  const node = asked.stdout.trim();
  return inBox(node, args, [node], allowed);
}
