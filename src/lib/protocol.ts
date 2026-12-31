/** What crosses between the page and the engine worker.
 *
 * There is no server, so this is the only boundary the app has -- and it is
 * not one that could have been designed away. OPFS's synchronous handle is not
 * exposed on the main thread, and unzipping a large drop on it would freeze
 * the tab regardless. So the engine lives in a worker and this file is the
 * contract. Reading a PDF is not the engine's: `read.ts` runs on the page,
 * where pdf.js has the document open, and the engine keeps what comes out.
 *
 * Declared as a map of method -> {params, result} rather than as an interface
 * of functions, because both sides need the *types* separately: the client
 * builds a `Call` and the worker returns a `Reply`, and neither ever holds the
 * other's function. Adding a method here is a type error on the worker until
 * it is handled, which is the point.
 */

import type { Analysis } from "./analysis";
import type { Edits } from "./edits";

// ---- staging --------------------------------------------------------------

/** Where a staged copy of a document came from. `browser` is the workspace
 *  already in OPFS from an earlier visit, seeded into the stage on load so
 *  that resuming it, adding to it and replacing it are all the same flow. */
export type Origin = "workspace" | "loose" | "browser";

/** What a row in the staged listing is, relative to the workspace it will
 *  join. On a fresh workspace every row is `new` and the landing says nothing;
 *  on a continue it marks only what deviates; the landing shows these
 *  marks beside each row. */
export type Status =
  /** In the manifest, and the same bytes. */
  | "unchanged"
  /** Not in the manifest; will be added. */
  | "new"
  /** In the manifest, different bytes underneath. A commit starts the
   *  document over: its edits and done mark were made on the old bytes'
   *  blocks, and are dropped with them. */
  | "revised"
  /** In the manifest, no file. The decisions are kept and wait for it. */
  | "missing"
  /** The same bytes already staged under another id. */
  | "duplicate"
  /** Two different files want the same id. Nothing commits until a person
   *  keeps one. */
  | "conflict";

export interface Candidate {
  sha256: string;
  /** The filename as it arrived, so a conflict can be told apart by it. */
  name: string;
  bytes: number;
  from: Origin;
}

export interface StageRow {
  docId: string;
  status: Status;
  /** Empty when missing, one normally, more than one when in conflict. */
  candidates: Candidate[];
}

export interface StagedWorkspace {
  /** The folder or archive it came from; null for the browser's own. */
  name: string | null;
  origin: "upload" | "browser";
  /** How many documents its manifest lists. */
  listed: number;
}

export interface StageView {
  workspace: StagedWorkspace | null;
  /** What the workspace will be called once committed: a name given on the
   *  landing, or else the one its manifest carries. Null for one with
   *  neither -- loose PDFs, or a workspace never named. Not the folder or
   *  archive it arrived as, which is `workspace.name`. */
  title: string | null;
  /** Why the workspace in this browser could not be opened, when it could
   *  not. `workspace` is null then, and nothing stages until it is
   *  discarded. */
  unreadable: string | null;
  rows: StageRow[];
}

export interface Engine {
  /** Hold dropped files in worker memory, classified against whatever is
   *  already staged. Nothing is written. `rejected` carries one line per
   *  thing that could not be staged -- a second workspace, an unreadable
   *  manifest -- for the drop zone to show. */
  stage: {
    params: { files: File[] };
    result: { view: StageView; rejected: string[] };
  };
  /** Take one staged copy out. Refused for the browser's own documents,
   *  which the editor removes, not the landing. */
  unstage: { params: { docId: string; sha256: string }; result: StageView };
  /** Resolve a conflict: keep this copy under the id and set the others
   *  aside. Taking the kept one out later brings them back. */
  keep: { params: { docId: string; sha256: string }; result: StageView };
  /** Resolve a conflict the other way: move this copy to the id `name`
   *  makes, in the same folder, so both stage. Refused onto an id already
   *  staged or listed, and for the browser's own documents. */
  renameCandidate: {
    params: { docId: string; sha256: string; name: string };
    result: StageView;
  };
  /** Forget the staged workspace. When it is the browser's own, readable or
   *  not, this empties OPFS -- the landing confirms first. Loose files stay
   *  staged. */
  discardWorkspace: { params: void; result: StageView };
  /** Name what will be committed. Written by the commit, not before. */
  nameStage: { params: { name: string }; result: StageView };
  /** The current stage. The first call seeds it from OPFS if a workspace is
   *  still there from an earlier visit. */
  stageView: { params: void; result: StageView };
  /** Write the stage to OPFS and clear it. Throws while a conflict stands. */
  commit: { params: void; result: { docs: string[] } };
  /** The committed workspace's documents, by id, for the editor to list. */
  docs: { params: void; result: string[] };
  /** The committed workspace's name, or null when it has none. */
  workspaceName: { params: void; result: string | null };
  /** Name the committed workspace; answers the name as kept. */
  renameWorkspace: { params: { name: string }; result: string };
  /** One committed document's bytes, for the editor to render. Moved to the
   *  page rather than copied, so a large PDF is not held twice. */
  source: { params: { docId: string }; result: Uint8Array<ArrayBuffer> };
  /** The engine's read of a committed document, as
   *  `.mdgest/<id>.pdf/analysis.json` holds it, or null while the document
   *  has not been read: the ordinary state of a fresh upload. */
  analysis: { params: { docId: string }; result: Analysis | null };
  /** Keep a document's read, and write its markdown from it: the analysis
   *  to the cache, the figures beside the markdown, and `markdown/<id>.md`.
   *  The figures' buffers are handed over, not copied, and are empty on the
   *  page afterwards. With `dropEdits`, the edits go with the read they
   *  were made on, and the markdown is written without them: a person
   *  asked for the document to be read again with the current reader. */
  convert: {
    params: {
      docId: string;
      analysis: Analysis;
      figures: Figure[];
      dropEdits?: boolean;
    };
    /** The edits the markdown was written with: the ones already in the
     *  cache, which a document read again keeps -- unless they were
     *  dropped, and then none. */
    result: Edits | null;
  };
  /** A document's edits, as `.mdgest/<id>.pdf/edits.json` holds them, or
   *  null when nobody has made any. Rejects with what is wrong with a file
   *  that does not read, rather than answering none. */
  edits: { params: { docId: string }; result: Edits | null };
  /** Keep a document's edits and write its markdown again with them.
   *  `markdown` is the text the page just emitted for the screen. Refused
   *  for a document that has not been read. */
  saveEdits: {
    params: { docId: string; edits: Edits; markdown: string };
    result: void;
  };
  /** One of a document's figures, as `convert` wrote it, or null when there
   *  is no such file. Moved to the page, like `source`. */
  asset: {
    params: { docId: string; name: string };
    result: Uint8Array<ArrayBuffer> | null;
  };
  /** A document's figures: how many, and their bytes together. Every file
   *  under `markdown/<doc>.assets/`, whether or not the markdown still
   *  names it. */
  assetBytes: {
    params: { docId: string };
    result: { files: number; bytes: number };
  };
}

/** A figure's PNG, named as it sits in `markdown/<doc>.assets/`. */
export interface Figure {
  name: string;
  bytes: ArrayBuffer;
}

export type Method = keyof Engine;
export type Params<M extends Method> = Engine[M]["params"];
export type Result<M extends Method> = Engine[M]["result"];

export interface Call<M extends Method = Method> {
  id: number;
  method: M;
  params: Params<M>;
}

/** An error crosses as data, because an Error does not survive structured
 *  clone with its type intact -- `postMessage(new TypeError())` arrives as a
 *  plain Error and the name is lost. Carrying it explicitly means the client
 *  can rebuild something a `catch` can still branch on. */
export interface Failure {
  name: string;
  message: string;
  stack?: string;
}

export type Reply<M extends Method = Method> =
  | { id: number; ok: true; result: Result<M> }
  | { id: number; ok: false; error: Failure };

/** Sent once, unprompted, with id 0: that the worker is ready to take calls,
 *  or why it cannot be. The client queues until one arrives rather than
 *  racing the worker's first import. */
export const READY = "__engine_ready__" as const;
export type Startup =
  { id: 0; ready: typeof READY } | { id: 0; ok: false; error: Failure };
