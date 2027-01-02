import { useEffect, useState } from "react";
import { chunkedSecureStoreAdapter as store } from "@/lib/supabase";

// Only an explicit edit writes a draft. Server refreshes may change the
// fallback, but never replace a local edit (including an intentional blank).
export function useDraft(key: string | null, fallback: string, guestKey?: string) {
  const [draft, setDraft] = useState<{ key: string; value: string | null }>();
  const [failedKey, setFailedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let active = true;
    setDraft(undefined);
    const restore = async (target: string) => {
      const saved = await store.getItem(target);
      // Carry a guest diagnosis through sign-in without replacing a user's own work.
      if (!guestKey || saved !== null || !active) return saved;
      const guest = await store.getItem(guestKey);
      if (guest !== null && active) {
        await store.setItem(target, guest);
        await store.removeItem(guestKey);
      }
      return guest;
    };
    void restore(key).then(
      (value) => { if (active) setDraft({ key, value }); },
      () => {
        if (!active) return;
        setFailedKey(key);
        setDraft({ key, value: null });
      }
    );
    return () => { active = false; };
  }, [key, guestKey]);

  const ready = !!key && draft?.key === key;
  function save(value: string | null) {
    if (!key || !ready) return;
    setDraft({ key, value });
    const write = value === null ? store.removeItem(key) : store.setItem(key, value);
    void write.then(
      () => setFailedKey((prev) => prev === key ? null : prev),
      () => setFailedKey(key)
    );
  }

  return {
    ready,
    value: ready ? draft.value ?? fallback : "",
    save,
    failed: !!key && key === failedKey,
  };
}
