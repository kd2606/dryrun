"use client";

import { useEffect, useMemo, useRef } from "react";
import CodeMirror, { Prec, keymap } from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";

export interface CodeEditorInnerProps {
  value: string;
  onChange: (value: string) => void;
  onRunShortcut?: () => void;
  readOnly?: boolean;
}

export default function CodeEditorInner({
  value,
  onChange,
  onRunShortcut,
  readOnly = false,
}: CodeEditorInnerProps) {
  const runShortcutRef = useRef<(() => void) | undefined>(onRunShortcut);

  useEffect(() => {
    runShortcutRef.current = onRunShortcut;
  }, [onRunShortcut]);

  const extensions = useMemo(
    () => [
      javascript({ jsx: false, typescript: false }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              if (runShortcutRef.current) {
                runShortcutRef.current();
                return true;
              }
              return false;
            },
          },
        ])
      ),
    ],
    []
  );

  return (
    <CodeMirror
      value={value}
      height="480px"
      theme={oneDark}
      extensions={extensions}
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
  );
}
