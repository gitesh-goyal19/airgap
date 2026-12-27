/* Stage 3: the Monaco code editor.

   - ONE editor instance; switching tabs swaps the Monaco MODEL (each open file
     gets its own in-memory model = its own undo history). Models are disposed
     when their tab closes to avoid leaks.
   - Dirty = the model's alternative version id differs from the version id
     recorded at load/save time, so UNDOING back to the saved state clears the dot.
   - Nothing is ever written to localStorage/sessionStorage: content lives in
     memory (models) only.
*/
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { editor as monacoEditorTypes } from "monaco-editor/editor/editor.api";
import { loadMonaco, type Monaco } from "./monacoSetup";
import { languageFor } from "./languages";

const FONT_SIZE = 13;

export interface EditorApi {
  getContent(path: string): string | null;
  markSaved(path: string): void;
  isDirty(path: string): boolean;
  replaceContent(path: string, content: string): void;
  renameModel(oldPath: string, newPath: string, wasDirty: boolean): void;
}

export interface EditorTab {
  path: string;
  content: string | null; // null = error tab (413/415): no model is created
}

interface ModelRec {
  model: monacoEditorTypes.ITextModel;
  savedVersion: number;
}

interface CodeEditorProps {
  wsId: string;
  active: string | null;
  tabs: EditorTab[];
  onDirty(path: string, dirty: boolean): void;
  onCursor(state: { line: number; col: number; sel: number }): void;
  onSave(): void;
}

const CodeEditor = forwardRef<EditorApi, CodeEditorProps>(function CodeEditor(
  { wsId, active, tabs, onDirty, onCursor, onSave }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<monacoEditorTypes.IStandaloneCodeEditor | null>(null);
  const modelsRef = useRef<Map<string, ModelRec>>(new Map());
  const onSaveRef = useRef(onSave);
  const onDirtyRef = useRef(onDirty);
  const onCursorRef = useRef(onCursor);
  const [ready, setReady] = useState(false);

  onSaveRef.current = onSave;
  onDirtyRef.current = onDirty;
  onCursorRef.current = onCursor;

  // Load Monaco (dynamic import) and create the single editor instance.
  useEffect(() => {
    let disposed = false;
    let editor: monacoEditorTypes.IStandaloneCodeEditor | null = null;
    loadMonaco().then((monaco) => {
      if (disposed || !hostRef.current) return;
      monacoRef.current = monaco;
      editor = monaco.editor.create(hostRef.current, {
        theme: "airgap",
        automaticLayout: true, // resizes with splitters, window and collapsed panes
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontSize: FONT_SIZE,
        tabSize: 4,
        wordWrap: "off",
      });
      editorRef.current = editor;
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onSaveRef.current());
      editor.onDidChangeCursorPosition(() => reportCursor());
      editor.onDidChangeCursorSelection(() => reportCursor());
      setReady(true);
    });
    function reportCursor() {
      const ed = editorRef.current;
      if (!ed) return;
      const pos = ed.getPosition();
      const sel = ed.getSelection();
      const selLen = sel && !sel.isEmpty()
        ? (ed.getModel()?.getValueInRange(sel).length ?? 0)
        : 0;
      onCursorRef.current({ line: pos?.lineNumber ?? 1, col: pos?.column ?? 1, sel: selLen });
    }
    return () => {
      disposed = true;
      editor?.dispose();
      modelsRef.current.forEach((rec) => rec.model.dispose());
      modelsRef.current.clear();
      editorRef.current = null;
      monacoRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep models in sync with the open tabs; swap the active model (never recreate).
  useEffect(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    if (!ready || !monaco || !editor) return;
    const wanted = new Set(tabs.map((t) => t.path));
    for (const [path, rec] of modelsRef.current) {
      if (!wanted.has(path)) {
        rec.model.dispose();
        modelsRef.current.delete(path);
      }
    }
    for (const t of tabs) {
      if (t.content == null || modelsRef.current.has(t.path)) continue;
      const uri = monaco.Uri.parse(`inmemory://ws/${wsId}/${t.path}`);
      if (monaco.editor.getModel(uri)) continue; // never double-create
      const model = monaco.editor.createModel(t.content, languageFor(t.path), uri);
      const rec: ModelRec = { model, savedVersion: model.getAlternativeVersionId() };
      model.onDidChangeContent(() => {
        onDirtyRef.current(t.path, model.getAlternativeVersionId() !== rec.savedVersion);
      });
      modelsRef.current.set(t.path, rec);
    }
    const activeModel = active ? modelsRef.current.get(active)?.model : null;
    if (editor.getModel() !== activeModel) editor.setModel(activeModel ?? null);
  }, [ready, tabs, active, wsId]);

  useImperativeHandle(ref, () => ({
    getContent(path) {
      return modelsRef.current.get(path)?.model.getValue() ?? null;
    },
    markSaved(path) {
      const rec = modelsRef.current.get(path);
      if (!rec) return;
      rec.savedVersion = rec.model.getAlternativeVersionId();
      onDirtyRef.current(path, false);
    },
    isDirty(path) {
      const rec = modelsRef.current.get(path);
      return !!rec && rec.model.getAlternativeVersionId() !== rec.savedVersion;
    },
    replaceContent(path, content) {
      const rec = modelsRef.current.get(path);
      if (!rec) return;
      rec.model.setValue(content); // resets undo history — used by 409 "Reload"
      rec.savedVersion = rec.model.getAlternativeVersionId();
      onDirtyRef.current(path, false);
    },
    renameModel(oldPath, newPath, wasDirty) {
      const monaco = monacoRef.current;
      const rec = modelsRef.current.get(oldPath);
      if (!monaco || !rec) return;
      const content = rec.model.getValue();
      rec.model.dispose();
      modelsRef.current.delete(oldPath);
      const uri = monaco.Uri.parse(`inmemory://ws/${wsId}/${newPath}`);
      const model = monaco.editor.createModel(content, languageFor(newPath), uri);
      const next: ModelRec = { model, savedVersion: wasDirty ? -1 : model.getAlternativeVersionId() };
      model.onDidChangeContent(() => {
        onDirtyRef.current(newPath, model.getAlternativeVersionId() !== next.savedVersion);
      });
      modelsRef.current.set(newPath, next);
      const editor = editorRef.current;
      if (editor && active === oldPath) editor.setModel(model);
    },
  }));

  return <div ref={hostRef} className="ide-monaco-host" />;
});

export default CodeEditor;
