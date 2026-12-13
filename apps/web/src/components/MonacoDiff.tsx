import { useEffect, useRef } from "react";
import { monaco } from "../lib/monaco";

interface MonacoDiffProps {
  original: string;
  modified: string;
  language: string;
  height: number;
}

export default function MonacoDiff({ original, modified, language, height }: MonacoDiffProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const modelsRef = useRef<{
    original: monaco.editor.ITextModel;
    modified: monaco.editor.ITextModel;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const originalModel = monaco.editor.createModel(original, language);
    const modifiedModel = monaco.editor.createModel(modified, language);
    const editor = monaco.editor.createDiffEditor(container, {
      readOnly: true,
      originalEditable: false,
      theme: "harness-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 12,
      renderSideBySide: container.clientWidth >= 720
    });
    editor.setModel({ original: originalModel, modified: modifiedModel });
    modelsRef.current = { original: originalModel, modified: modifiedModel };

    return () => {
      editor.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
      modelsRef.current = null;
    };
    // The models are created once per language; content updates use the effect below.
  }, [language]);

  useEffect(() => {
    const models = modelsRef.current;
    if (!models) return;
    if (models.original.getValue() !== original) models.original.setValue(original);
    if (models.modified.getValue() !== modified) models.modified.setValue(modified);
  }, [original, modified]);

  return <div ref={containerRef} className="diff-editor" style={{ height }} />;
}
