import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";

// Bundle the editor worker locally so the app never depends on a CDN.
self.MonacoEnvironment = {
  getWorker: () => new editorWorker()
};

monaco.editor.defineTheme("harness-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#14171c",
    "editorGutter.background": "#14171c",
    "diffEditor.insertedTextBackground": "#1f6f3f4d",
    "diffEditor.removedTextBackground": "#7a2b2b4d",
    "diffEditor.diagonalFill": "#14171c"
  }
});

export { monaco };
