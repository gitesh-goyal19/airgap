/* Stage 3: local, offline Monaco setup.

   - Loaded ONLY via dynamic import() from CodeEditor.tsx, so Monaco and its
     worker live in separate chunks that are fetched on the IDE page alone.
   - We import `editor.api` plus ONLY the basic tokenizer register files for the
     languages we need. We do NOT import the full `monaco-editor` entry or the
     `vs/language/*` language-service packages (TypeScript/JSON/CSS/HTML
     services) — those need extra web workers; IntelliSense is out of scope.
     Files without a tokenizer (e.g. .json) open as plain text.
   - The single editor worker is provided locally with Vite's `?worker` import —
     no CDN, no external URL ever.
*/
import EditorWorker from "monaco-editor/editor/editor.worker?worker";

export type Monaco = typeof import("monaco-editor/editor/editor.api");

// Tokenizer-only contributions (syntax highlighting, no language services).
const TOKENIZERS: readonly Promise<unknown>[] = [
  import("monaco-editor/languages/definitions/python/register.js"),
  import("monaco-editor/languages/definitions/javascript/register.js"),
  import("monaco-editor/languages/definitions/typescript/register.js"),
  import("monaco-editor/languages/definitions/markdown/register.js"),
  import("monaco-editor/languages/definitions/yaml/register.js"),
  import("monaco-editor/languages/definitions/shell/register.js"),
  import("monaco-editor/languages/definitions/sql/register.js"),
  import("monaco-editor/languages/definitions/css/register.js"),
  import("monaco-editor/languages/definitions/html/register.js"),
  import("monaco-editor/languages/definitions/xml/register.js"),
  import("monaco-editor/languages/definitions/dockerfile/register.js"),
  import("monaco-editor/languages/definitions/ini/register.js"),
];

let promise: Promise<Monaco> | null = null;

export function loadMonaco(): Promise<Monaco> {
  promise ??= (async () => {
    const monaco = await import("monaco-editor/editor/editor.api");
    await Promise.all(TOKENIZERS);
    // Local worker only. One worker instance per request, like upstream monaco.
    (self as unknown as { MonacoEnvironment: { getWorker(): Worker } }).MonacoEnvironment = {
      getWorker: () => new EditorWorker(),
    };
    // Theme derived at runtime from the app's own CSS variables (dark base).
    const css = getComputedStyle(document.documentElement);
    const v = (name: string): string => css.getPropertyValue(name).trim();
    monaco.editor.defineTheme("airgap", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": v("--panel"),
        "editor.foreground": v("--text"),
        "editorGutter.background": v("--panel"),
        "editorLineNumber.foreground": v("--muted"),
        "editorLineNumber.activeForeground": v("--accent"),
        "editor.selectionBackground": v("--accent-soft"),
        "editor.lineHighlightBackground": v("--bg"),
        "editorWidget.background": v("--panel"),
        "editorWidget.border": v("--border"),
      },
    });
    return monaco;
  })();
  return promise;
}
