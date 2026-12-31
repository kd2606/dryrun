"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

function CodeEditorSkeleton() {
  return (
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
  );
}

const CodeEditorInner = dynamic(
  () => import("@/components/workbench/code-editor-inner"),
  {
    ssr: false,
    loading: () => <CodeEditorSkeleton />,
  }
);

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  onRunShortcut?: () => void;
  readOnly?: boolean;
}

export function CodeEditor({
  value,
  onChange,
  onRunShortcut,
  readOnly = false,
}: CodeEditorProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-[#282c34]">
      {mounted ? (
        <CodeEditorInner
          value={value}
          onChange={onChange}
          onRunShortcut={onRunShortcut}
          readOnly={readOnly}
        />
      ) : (
        <CodeEditorSkeleton />
      )}
    </div>
  );
}
