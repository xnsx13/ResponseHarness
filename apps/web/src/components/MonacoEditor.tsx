import { useEffect, useRef } from "react";
import { monaco } from "../lib/monaco";

interface MonacoEditorProps {
  value: string;
  language: string;
  onChange: (value: string) => void;
}

export default function MonacoEditor({ value, language, onChange }: MonacoEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const model = monaco.editor.createModel(value, language);
    const editor = monaco.editor.create(container, {
      model,
      theme: "harness-dark",
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 13,
      tabSize: 2
    });
    editor.onDidChangeModelContent(() => onChangeRef.current(editor.getValue()));
    editorRef.current = editor;

    return () => {
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
    // The model is created once per language; content updates use the effect below.
  }, [language]);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && editor.getValue() !== value) editor.setValue(value);
  }, [value]);

  return <div ref={containerRef} className="code-editor" />;
}
