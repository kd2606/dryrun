"use client";

import dynamic from "next/dynamic";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false,
  loading: () => (
    <div
      role="status"
      aria-label="Loading code editor"
      className="flex h-[380px] flex-col gap-2 rounded-lg border border-line bg-canvas p-4 lg:h-[480px]"
    >
      <div className="h-3.5 w-2/5 animate-pulse rounded bg-elevated" />
      <div className="h-3.5 w-3/4 animate-pulse rounded bg-elevated" />
      <div className="h-3.5 w-1/2 animate-pulse rounded bg-elevated" />
      <div className="h-3.5 w-5/6 animate-pulse rounded bg-elevated" />
      <div className="h-3.5 w-2/3 animate-pulse rounded bg-elevated" />
    </div>
  ),
});

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

const EXTENSIONS = [javascript({ jsx: false, typescript: false })];

export function CodeEditor({ value, onChange, readOnly = false }: CodeEditorProps) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-[#282c34]">
      <CodeMirror
        value={value}
        height="480px"
        theme={oneDark}
        extensions={EXTENSIONS}
        editable={!readOnly}
        onChange={onChange}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLineGutter: true,
          highlightActiveLine: true,
          foldGutter: true,
          autocompletion: false,
          bracketMatching: true,
          closeBrackets: true,
          tabSize: 2,
        }}
        className="font-mono text-[13px]"
      />
    </div>
  );
}
