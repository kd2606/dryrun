import { useCallback, useEffect, useRef } from "react";

export function useRefresh(load: (signal: AbortSignal, refreshing: boolean) => Promise<void>) {
  const controller = useRef<AbortController | null>(null);
  const cancel = useCallback(() => controller.current?.abort(), []);
  const refresh = useCallback((pull = false) => {
    cancel();
    const next = new AbortController();
    controller.current = next;
    void load(next.signal, pull);
  }, [cancel, load]);

  useEffect(() => cancel, [cancel]);
  return { refresh, cancel };
}
