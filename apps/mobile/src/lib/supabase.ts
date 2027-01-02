import "react-native-url-polyfill/auto";
import { AppState, type AppStateStatus } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getOptionalSupabasePublicConfig } from "@/lib/env";

/**
 * Safely under the 2048-byte per-entry limit of expo-secure-store.
 */
const CHUNK_BYTE_LIMIT = 1800;

function sanitizeStoreKey(rawKey: string): string {
  return rawKey.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function utf8ByteLength(input: string): number {
  let bytes = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.codePointAt(i);
    if (code === undefined) break;
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code <= 0xffff) {
      bytes += 3;
    } else {
      bytes += 4;
      i += 1;
    }
  }
  return bytes;
}

/**
 * Splits a string into UTF-8 byte-bounded chunks without breaking surrogate pairs.
 */
function splitByUtf8Bytes(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const char of value) {
    const charBytes = utf8ByteLength(char);
    if (current.length > 0 && currentBytes + charBytes > maxBytes) {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [""];
}

// Serialize reads, writes and removal per key, including rapid draft edits.
const pending = new Map<string, Promise<void>>();

function serial<T>(key: string, operation: (base: string) => Promise<T>): Promise<T> {
  const base = sanitizeStoreKey(key);
  const result = (pending.get(base) ?? Promise.resolve()).then(() => operation(base));
  const tail = result.then(() => {}, () => {});
  pending.set(base, tail);
  void tail.then(() => {
    if (pending.get(base) === tail) pending.delete(base);
  });
  return result;
}

async function readSet(base: string) {
  const raw = await SecureStore.getItemAsync(base + ".__chunks");
  if (raw === null) return { prefix: base, count: 0 };
  // Legacy manifests contain only the decimal chunk count.
  const match = /^(?:([ab]):)?([1-9][0-9]*)$/.exec(raw);
  if (!match) throw new Error("Invalid storage manifest.");
  return { prefix: match[1] ? base + "." + match[1] : base, count: Number(match[2]) };
}

async function clearSet({ prefix, count }: { prefix: string; count: number }) {
  if (!count) await SecureStore.deleteItemAsync(prefix);
  for (let i = 0; i < count; i++) {
    await SecureStore.deleteItemAsync(prefix + ".__" + i);
  }
}

export const chunkedSecureStoreAdapter = {
  getItem(key: string): Promise<string | null> {
    return serial(key, async (base) => {
      const { prefix, count } = await readSet(base);
      if (!count) return SecureStore.getItemAsync(base);
      const parts: string[] = [];
      for (let i = 0; i < count; i++) {
        const part = await SecureStore.getItemAsync(prefix + ".__" + i);
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join("");
    });
  },

  setItem(key: string, value: string): Promise<void> {
    return serial(key, async (base) => {
      const previous = await readSet(base);
      const slot = previous.prefix === base + ".a" ? "b" : "a";
      const prefix = base + "." + slot;
      const chunks = splitByUtf8Bytes(value, CHUNK_BYTE_LIMIT);
      let count = 0;
      try {
        for (const chunk of chunks) {
          await SecureStore.setItemAsync(prefix + ".__" + count, chunk);
          count++;
        }
        // Only this final write makes the staged generation visible.
        await SecureStore.setItemAsync(base + ".__chunks", slot + ":" + count);
      } catch (error) {
        await clearSet({ prefix, count }).catch(() => {});
        throw error;
      }
      await clearSet(previous).catch(() => {});
    });
  },

  removeItem(key: string): Promise<void> {
    return serial(key, async (base) => {
      const previous = await readSet(base);
      // Delete legacy inline data first so it cannot resurface on logout.
      await SecureStore.deleteItemAsync(base);
      await SecureStore.deleteItemAsync(base + ".__chunks");
      if (previous.count) await clearSet(previous);
    });
  },
};

let cachedClient: SupabaseClient | null = null;
let appStateSubscribed = false;

export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient) {
    return cachedClient;
  }
  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return null;
  }

  cachedClient = createClient(config.url, config.anonKey, {
    auth: {
      storage: chunkedSecureStoreAdapter,
      flowType: "pkce",
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  if (!appStateSubscribed) {
    appStateSubscribed = true;
    const handleAppState = (state: AppStateStatus) => {
      if (!cachedClient) return;
      if (state === "active") {
        void cachedClient.auth.startAutoRefresh();
      } else {
        void cachedClient.auth.stopAutoRefresh();
      }
    };
    AppState.addEventListener("change", handleAppState);
    if (AppState.currentState === "active") {
      void cachedClient.auth.startAutoRefresh();
    }
  }

  return cachedClient;
}
