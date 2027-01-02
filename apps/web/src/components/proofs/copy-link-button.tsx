"use client";

import { useState } from "react";
import { proofUrl } from "@/lib/social";
import { Check, Copy } from "lucide-react";

interface CopyLinkButtonProps {
  shareSlug: string;
  disabled?: boolean;
}

export function CopyLinkButton({ shareSlug, disabled = false }: CopyLinkButtonProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const url = proofUrl(shareSlug);
  const handleCopy = async () => {
    if (disabled) return;
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopyError("Select and copy the link below.");
    }
  };

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={handleCopy}
        disabled={disabled}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-line bg-elevated px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-line-strong hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        {copied ? "Copied" : "Copy Public Link"}
      </button>
      {copyError && !disabled ? (
        <label className="flex flex-col gap-1 text-xs text-zinc-300">
          {copyError}
          <input
            aria-label="Public proof link"
            readOnly
            value={url}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className="w-52 rounded border border-line-strong bg-canvas p-2 font-mono"
          />
        </label>
      ) : null}
    </div>
  );
}
