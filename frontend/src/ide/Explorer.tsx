/* Stage 2+: lazy file explorer — one directory level fetched per expand.
   All create/rename/delete/upload UX is in-page (no window.prompt/confirm/alert). */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiJson, type Session } from "../api";

export interface TreeEntry {
  name: string;
  type: "file" | "folder";
  size: number | null;
}

export const HIDDEN_NOTE = ".git, node_modules and __pycache__ are hidden";

const HIDDEN_DIRS = new Set([".git", "node_modules", "__pycache__"]);
const MAX_FILE_BYTES = 1024 * 1024; // WORKSPACE_MAX_FILE_KB default (1 MB)
const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|pdf|zip|gz|tgz|tar|rar|7z|exe|dll|so|dylib|bin|pyc|pyo|woff2?|ttf|otf|eot|mp3|mp4|wav|ogg|webm|mov|avi|sqlite|db|DS_Store)$/i;

type Editing =
  | { kind: "file" | "folder"; dir: string; value: string }
  | { kind: "rename"; dir: string; path: string; value: string };

interface UploadState {
  done: number;
  total: number;
  current: string;
  canceled: boolean;
}

interface UploadSummary {
  uploaded: number;
  skipped: Array<{ name: string; reason: string }>;
  failed: Array<{ name: string; reason: string }>;
  canceled: boolean;
}

interface MenuState {
  x: number;
  y: number;
  dir: string;
  path: string | null;
  isFolder: boolean;
}

function fmtSize(n: number | null): string {
  if (n == null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}

function dirnameOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function hiddenRelPath(path: string): boolean {
  return path.split("/").slice(0, -1).some((seg) => HIDDEN_DIRS.has(seg));
}

function nameError(name: string): string | null {
  if (!name) return "Name cannot be empty.";
  if (name.length > 255) return "Name is too long.";
  if (name === "." || name === "..") return "That name is not allowed.";
  if (name.includes("/") || name.includes("\\")) return "Name cannot contain slashes.";
  if (name.includes("\0")) return "Name contains an invalid character.";
  return null;
}

export default function Explorer({
  sess,
  ws,
  selected,
  onSelect,
  onRenamed,
  onDeleted,
  onConfirmDirtyDelete,
  onCreateWorkspace,
  treeKey,
}: {
  sess: Session;
  ws: { id: string; name: string } | null;
  selected: string | null;
  onSelect: (path: string | null, isFolder: boolean) => void;
  onRenamed?(oldPath: string, newPath: string): void;
  onDeleted?(path: string, isFolder: boolean): void;
  /** Resolves false to BLOCK the deletion (dirty open tab, user chose to keep it). */
  onConfirmDirtyDelete?(path: string, isFolder: boolean): Promise<boolean>;
  onCreateWorkspace?(): void;
  treeKey?: number;
}) {
  const [levels, setLevels] = useState<Map<string, TreeEntry[]>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<Editing | null>(null);
  const [editError, setEditError] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ path: string; isFolder: boolean } | null>(null);

  const uploadFilesRef = useRef<HTMLInputElement | null>(null);
  const uploadFolderRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef("");
  const uploadCancelRef = useRef(false);
  const [uploading, setUploading] = useState<UploadState | null>(null);
  const [uploadSummary, setUploadSummary] = useState<UploadSummary | null>(null);

  const fetchLevel = useCallback(async (dir: string) => {
    if (!ws) return;
    setLoading(true);
    setError("");
    try {
      const params = dir ? `?path=${encodeURIComponent(dir)}` : "";
      const d = await apiJson<{ entries: TreeEntry[] }>(
        `/workspaces/${ws.id}/tree${params}`, sess);
      setLevels((m) => new Map(m).set(dir, d.entries));
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to load tree");
    } finally {
      setLoading(false);
    }
  }, [ws, sess]);

  useEffect(() => {
    setLevels(new Map());
    setExpanded(new Set());
    setEditing(null);
    setMenu(null);
    setUploadSummary(null);
    onSelect(null, false);
    if (ws) fetchLevel("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws?.id]);

  // Re-fetch the tree when a file was created elsewhere (e.g. code-chat proposal).
  useEffect(() => {
    if (!ws) return;
    void fetchLevel("");
    for (const dir of expanded) void fetchLevel(dir);
  }, [treeKey, ws?.id]);

  useEffect(() => {
    if (!menu) return;
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setMenu(null); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  useEffect(() => {
    if (!confirmDelete) return;
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setConfirmDelete(null); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete]);

  function toggleFolder(dir: string) {
    if (expanded.has(dir)) {
      setExpanded((s) => new Set([...s].filter((x) => x !== dir)));
    } else {
      setExpanded((s) => new Set([...s, dir]));
      if (!levels.has(dir)) void fetchLevel(dir);
    }
  }

  async function refreshAll() {
    await fetchLevel("");
    for (const dir of expanded) await fetchLevel(dir);
  }

  async function runApi(path: string, init: RequestInit, refreshDirs: Iterable<string> = expanded) {
    setBusy(true);
    setError("");
    try {
      await apiJson(path, sess, init);
      await fetchLevel("");
      for (const dir of new Set(refreshDirs)) await fetchLevel(dir);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "operation failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function parentOf(): string {
    if (!selected) return "";
    if (expanded.has(selected)) return selected;
    const i = selected.lastIndexOf("/");
    return i === -1 ? "" : selected.slice(0, i);
  }

  function startNew(kind: "file" | "folder", dirOverride?: string) {
    setMenu(null);
    setEditError("");
    setEditing({ kind, dir: dirOverride ?? parentOf(), value: "" });
  }

  function startRename(path: string) {
    setMenu(null);
    setEditError("");
    setEditing({ kind: "rename", dir: dirnameOf(path), path, value: basename(path) });
  }

  async function submitEdit() {
    const e = editing;
    if (!e) return;
    const name = e.value.trim();
    const err = nameError(name);
    if (err) { setEditError(err); return; }
    if (e.kind === "rename") {
      if (name === basename(e.path)) { setEditing(null); return; }
      const newPath = e.dir ? `${e.dir}/${name}` : name;
      setBusy(true);
      setEditError("");
      try {
        await apiJson(`/workspaces/${ws!.id}/entry`, sess, {
          method: "PATCH",
          body: JSON.stringify({ path: e.path, new_path: newPath }),
        });
        onRenamed?.(e.path, newPath);
        setExpanded((prev) => {
          const next = new Set<string>();
          for (const p of prev) {
            if (p === e.path) next.add(newPath);
            else if (p.startsWith(e.path + "/")) next.add(newPath + p.slice(e.path.length));
            else next.add(p);
          }
          return next;
        });
        setEditing(null);
        await fetchLevel("");
        if (expanded.has(e.path)) await fetchLevel(newPath);
        for (const dir of expanded) {
          if (dir !== e.path && !dir.startsWith(e.path + "/")) await fetchLevel(dir);
        }
      } catch (err2) {
        setEditError(err2 instanceof Error ? err2.message : "rename failed");
      } finally {
        setBusy(false);
      }
      return;
    }
    const path = e.dir ? `${e.dir}/${name}` : name;
    const ok = await runApi(`/workspaces/${ws!.id}/entry`, {
      method: "POST",
      body: JSON.stringify({ path, type: e.kind }),
    }, e.kind === "folder" ? [e.dir, path] : [e.dir]);
    if (!ok) return;
    setEditing(null);
    if (e.kind === "folder") setExpanded((s) => new Set([...s, path]));
    else onSelect(path, false);
  }

  function contextMenu(e: React.MouseEvent, dir: string, path: string | null, isFolder: boolean) {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, dir, path, isFolder });
  }

  async function remove(path: string, isFolder: boolean) {
    setMenu(null);
    if (onConfirmDirtyDelete && !(await onConfirmDirtyDelete(path, isFolder))) return;
    setConfirmDelete({ path, isFolder });
  }

  async function confirmDeleteNow() {
    if (!confirmDelete) return;
    const { path, isFolder } = confirmDelete;
    setConfirmDelete(null);
    const ok = await runApi(`/workspaces/${ws!.id}/entry?path=${encodeURIComponent(path)}`,
      { method: "DELETE" });
    if (!ok) return;
    setExpanded((s) => new Set([...s].filter((p) => p !== path && !p.startsWith(path + "/"))));
    onDeleted?.(path, isFolder);
  }

  function triggerUpload(dir: string, folder: boolean) {
    setMenu(null);
    setUploadSummary(null);
    uploadTargetRef.current = dir;
    (folder ? uploadFolderRef : uploadFilesRef).current?.click();
  }

  async function startUpload(fileList: FileList | null, folderMode: boolean) {
    if (!ws || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    uploadCancelRef.current = false;
    setUploading({ done: 0, total: files.length, current: "", canceled: false });
    const summary: UploadSummary = { uploaded: 0, skipped: [], failed: [], canceled: false };
    const baseDir = uploadTargetRef.current;
    for (let i = 0; i < files.length; i++) {
      if (uploadCancelRef.current) {
        summary.canceled = true;
        summary.skipped.push({ name: `${files.length - i} remaining`, reason: "canceled" });
        break;
      }
      const f = files[i];
      const rel = folderMode ? (f.webkitRelativePath || f.name) : f.name;
      setUploading({ done: i, total: files.length, current: rel, canceled: false });
      if (hiddenRelPath(rel)) {
        summary.skipped.push({ name: rel, reason: "hidden system folder" });
        continue;
      }
      if (f.size > MAX_FILE_BYTES) {
        summary.skipped.push({ name: rel, reason: "larger than 1 MB" });
        continue;
      }
      if (BINARY_EXT.test(rel)) {
        summary.skipped.push({ name: rel, reason: "binary file" });
        continue;
      }
      let content: string;
      try {
        const buf = await f.arrayBuffer();
        content = new TextDecoder("utf-8", { fatal: true }).decode(buf);
        if (content.includes("\0")) throw new Error("binary");
      } catch {
        summary.skipped.push({ name: rel, reason: "not UTF-8 text" });
        continue;
      }
      const path = baseDir ? `${baseDir}/${rel}` : rel;
      try {
        const res = await api(`/workspaces/${ws.id}/file`, sess, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path, content }),
        });
        if (res.ok) {
          summary.uploaded += 1;
        } else if (res.status === 409) {
          summary.skipped.push({ name: rel, reason: "already exists (not overwritten)" });
        } else if (res.status === 413) {
          summary.skipped.push({ name: rel, reason: "file is too large" });
        } else if (res.status === 415) {
          summary.skipped.push({ name: rel, reason: "binary file" });
        } else {
          const txt = await res.text().catch(() => "");
          summary.failed.push({ name: rel, reason: `${res.status}${txt ? " " + txt.slice(0, 80) : ""}` });
        }
      } catch (e) {
        summary.failed.push({ name: rel, reason: e instanceof Error ? e.message : "network error" });
      }
    }
    setUploading(null);
    setUploadSummary(summary);
    await refreshAll();
  }

  if (!ws) {
    return (
      <div className="ide-explorer">
        <div className="ide-explorer-head"><span className="ide-explorer-title">Files</span></div>
        <div className="ide-explorer-empty">
          <p>No workspace yet.</p>
          {onCreateWorkspace && (
            <button className="ide-state-action" onClick={onCreateWorkspace}>Create workspace</button>
          )}
          <p className="ide-small ide-muted">{HIDDEN_NOTE}</p>
        </div>
      </div>
    );
  }

  function editRow(dir: string) {
    if (!editing || editing.kind === "rename" || editing.dir !== dir) return null;
    const isFile = editing.kind === "file";
    return (
      <div className="ide-editrow">
        <span className="ide-glyph">{isFile ? "▫" : "▸"}</span>
        <input
          autoFocus
          value={editing.value}
          placeholder={isFile ? "file name" : "folder name"}
          onChange={(e) => { setEditing({ ...editing, value: e.target.value }); setEditError(""); }}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); void submitEdit(); }
            if (e.key === "Escape") { setEditing(null); setEditError(""); }
          }}
          aria-label={isFile ? "New file name" : "New folder name"}
        />
        <button className="ide-iconbtn" title="Create" onClick={() => void submitEdit()} disabled={busy}>✓</button>
        <button className="ide-iconbtn" title="Cancel" onClick={() => { setEditing(null); setEditError(""); }}>×</button>
      </div>
    );
  }

  function renderLevel(dir: string, depth: number) {
    const entries = levels.get(dir);
    if (!entries) return null;
    return (
      <div className={depth > 0 ? "ide-nested" : ""}>
        {editRow(dir)}
        {entries.map((e) => {
          const path = dir ? `${dir}/${e.name}` : e.name;
          const isFolder = e.type === "folder";
          const renaming = editing?.kind === "rename" && editing.path === path;
          return (
            <div key={path}>
              <div className={`ide-rowwrap${selected === path ? " selected" : ""}`}>
                {renaming ? (
                  <div className="ide-editrow">
                    <span className="ide-glyph">{isFolder ? "▸" : "▫"}</span>
                    <input
                      autoFocus
                      value={editing.value}
                      onChange={(ev) => { setEditing({ ...editing, value: ev.target.value }); setEditError(""); }}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") { ev.preventDefault(); void submitEdit(); }
                        if (ev.key === "Escape") { setEditing(null); setEditError(""); }
                      }}
                      aria-label="Rename"
                    />
                    <button className="ide-iconbtn" title="Rename" onClick={() => void submitEdit()} disabled={busy}>✓</button>
                    <button className="ide-iconbtn" title="Cancel" onClick={() => { setEditing(null); setEditError(""); }}>×</button>
                  </div>
                ) : (
                  <button className="ide-row" role="treeitem"
                          aria-expanded={isFolder ? expanded.has(path) : undefined}
                          onClick={() => (isFolder ? toggleFolder(path) : onSelect(path, false))}
                          onContextMenu={(ev) => contextMenu(ev, dir, path, isFolder)}
                          title={path}>
                    <span className="ide-glyph">{isFolder ? (expanded.has(path) ? "▾" : "▸") : "▫"}</span>
                    <span className="ide-rowname">{e.name}</span>
                    <span className="ide-rowsize">{fmtSize(e.size)}</span>
                  </button>
                )}
                {!renaming && (
                  <span className="ide-rowactions">
                    <button className="ide-iconbtn" title="Rename"
                            onClick={() => startRename(path)} disabled={busy}>✎</button>
                    <button className="ide-iconbtn" title="Delete"
                            onClick={() => void remove(path, isFolder)} disabled={busy}>🗑</button>
                  </span>
                )}
              </div>
              {isFolder && expanded.has(path) && renderLevel(path, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  }

  const empty = !loading && levels.get("")?.length === 0 && !editing;

  return (
    <div className="ide-explorer">
      <div className="ide-explorer-head">
        <span className="ide-explorer-title" title={ws.name}>{ws.name}</span>
        <button className="ide-iconbtn" title="New file" aria-label="New file"
                onClick={() => startNew("file")} disabled={busy}>＋</button>
        <button className="ide-iconbtn" title="New folder" aria-label="New folder"
                onClick={() => startNew("folder")} disabled={busy}>▤</button>
        <button className="ide-iconbtn" title="Upload files" aria-label="Upload files"
                onClick={() => triggerUpload(parentOf(), false)} disabled={busy || !!uploading}>⤒</button>
        <button className="ide-iconbtn" title="Upload folder" aria-label="Upload folder"
                onClick={() => triggerUpload(parentOf(), true)} disabled={busy || !!uploading}>⤓</button>
        <button className="ide-iconbtn" title="Refresh" aria-label="Refresh"
                onClick={() => { void fetchLevel(""); for (const dir of expanded) void fetchLevel(dir); }}>⟳</button>
        <button className="ide-iconbtn" title="Collapse all" aria-label="Collapse all"
                onClick={() => setExpanded(new Set())}>⊟</button>
      </div>
      <input ref={uploadFilesRef} type="file" multiple className="hidden"
             onChange={(e) => { void startUpload(e.target.files, false); e.target.value = ""; }}
             aria-hidden tabIndex={-1} />
      <input ref={uploadFolderRef} type="file" className="hidden"
             // @ts-expect-error non-standard but supported by Chromium/WebKit
             webkitdirectory=""
             onChange={(e) => { void startUpload(e.target.files, true); e.target.value = ""; }}
             aria-hidden tabIndex={-1} />
      {uploading && (
        <div className="ide-upload">
          <div className="ide-upload-line">
            <span>Uploading {uploading.done + 1}/{uploading.total}: {uploading.current}</span>
            <button onClick={() => { uploadCancelRef.current = true; }}>Cancel</button>
          </div>
          <progress value={uploading.done} max={uploading.total} />
        </div>
      )}
      {uploadSummary && (
        <div className="ide-upload-summary">
          <div>
            Uploaded {uploadSummary.uploaded}.
            {uploadSummary.skipped.length > 0 && ` Skipped ${uploadSummary.skipped.length}.`}
            {uploadSummary.failed.length > 0 && ` Failed ${uploadSummary.failed.length}.`}
            {uploadSummary.canceled && " Canceled."}
          </div>
          {(uploadSummary.skipped.length > 0 || uploadSummary.failed.length > 0) && (
            <ul>
              {uploadSummary.skipped.map((s, i) => (
                <li key={`s${i}`} title={s.reason}>{s.name} — {s.reason}</li>
              ))}
              {uploadSummary.failed.map((s, i) => (
                <li key={`f${i}`} title={s.reason}>{s.name} — failed: {s.reason}</li>
              ))}
            </ul>
          )}
          <button onClick={() => setUploadSummary(null)}>Dismiss</button>
        </div>
      )}
      {loading && !levels.size && <div className="ide-state">Loading…</div>}
      {error && <div className="ide-state ide-error">{error}</div>}
      {editError && <div className="ide-state ide-error">{editError}</div>}
      <div className="ide-tree" role="tree"
           onContextMenu={(e) => {
             if (e.target === e.currentTarget) contextMenu(e, "", null, false);
           }}>
        {empty && (
          <div className="ide-explorer-empty">
            <p>This workspace is empty.</p>
            <div className="ide-empty-actions">
              <button onClick={() => startNew("file")}>New file</button>
              <button onClick={() => startNew("folder")}>New folder</button>
              <button onClick={() => triggerUpload("", false)}>Upload files</button>
            </div>
            <p className="ide-small ide-muted">{HIDDEN_NOTE}</p>
          </div>
        )}
        {renderLevel("", 0)}
      </div>

      {menu && (
        <>
          <div className="ide-menu-backdrop" onMouseDown={() => setMenu(null)}
               onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="ide-menu" role="menu"
               style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 240) }}>
            {menu.isFolder && (
              <>
                <button role="menuitem" onClick={() => startNew("file", menu.path ?? menu.dir)}>New file here</button>
                <button role="menuitem" onClick={() => startNew("folder", menu.path ?? menu.dir)}>New folder here</button>
                <button role="menuitem" onClick={() => triggerUpload(menu.path ?? menu.dir, false)}>Upload files here</button>
                <button role="menuitem" onClick={() => triggerUpload(menu.path ?? menu.dir, true)}>Upload folder here</button>
                <div className="ide-menu-sep" />
              </>
            )}
            {menu.path ? (
              <>
                <button role="menuitem" onClick={() => startRename(menu.path!)}>Rename</button>
                <button role="menuitem" className="ide-menu-danger"
                        onClick={() => void remove(menu.path!, menu.isFolder)}>Delete</button>
              </>
            ) : (
              <>
                <button role="menuitem" onClick={() => startNew("file", menu.dir)}>New file</button>
                <button role="menuitem" onClick={() => startNew("folder", menu.dir)}>New folder</button>
                <button role="menuitem" onClick={() => triggerUpload(menu.dir, false)}>Upload files</button>
                <button role="menuitem" onClick={() => triggerUpload(menu.dir, true)}>Upload folder</button>
                <div className="ide-menu-sep" />
                <button role="menuitem" onClick={() => {
                  setMenu(null);
                  void fetchLevel("");
                  for (const dir of expanded) void fetchLevel(dir);
                }}>Refresh</button>
                <button role="menuitem" onClick={() => { setMenu(null); setExpanded(new Set()); }}>Collapse all</button>
              </>
            )}
          </div>
        </>
      )}

      {confirmDelete && (
        <div className="ide-modal-backdrop" onMouseDown={() => setConfirmDelete(null)}>
          <div className="ide-modal" role="dialog" aria-modal="true"
               onMouseDown={(e) => e.stopPropagation()}>
            <p>Delete {confirmDelete.isFolder ? "folder" : "file"} "{confirmDelete.path}"?
              This cannot be undone.</p>
            <div className="ide-modal-actions">
              <button className="ide-dangerbtn" disabled={busy}
                      onClick={() => void confirmDeleteNow()}>Delete</button>
              <button onClick={() => setConfirmDelete(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
