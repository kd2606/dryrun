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

async function deleteChunkSet(baseKey: string): Promise<void> {
  const countKey = `${baseKey}.__chunks`;
  const rawCount = await SecureStore.getItemAsync(countKey);
  if (rawCount !== null) {
    const parsedCount = Number.parseInt(rawCount, 10);
    if (Number.isFinite(parsedCount) && parsedCount > 0) {
      for (let i = 0; i < parsedCount; i += 1) {
        await SecureStore.deleteItemAsync(`${baseKey}.__${i}`);
      }
    }
    await SecureStore.deleteItemAsync(countKey);
  }
  await SecureStore.deleteItemAsync(baseKey);
}

/**
 * Chunked expo-secure-store adapter preventing >2048-byte Supabase session failures.
 */
export const chunkedSecureStoreAdapter = {
  async getItem(key: string): Promise<string | null> {
    const baseKey = sanitizeStoreKey(key);
    const countKey = `${baseKey}.__chunks`;
    const rawCount = await SecureStore.getItemAsync(countKey);
    if (rawCount !== null) {
      const count = Number.parseInt(rawCount, 10);
      if (!Number.isFinite(count) || count <= 0) {
        await deleteChunkSet(baseKey);
        return null;
      }
      const parts: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const chunk = await SecureStore.getItemAsync(`${baseKey}.__${i}`);
        if (chunk === null) {
          // Incomplete chunk set: clean up and treat as missing session.
          await deleteChunkSet(baseKey);
          return null;
        }
        parts.push(chunk);
      }
      return parts.join("");
    }
    return SecureStore.getItemAsync(baseKey);
  },

  async setItem(key: string, value: string): Promise<void> {
    const baseKey = sanitizeStoreKey(key);
    const countKey = `${baseKey}.__chunks`;

    const previousCountRaw = await SecureStore.getItemAsync(countKey);
    const previousCount = previousCountRaw ? Number.parseInt(previousCountRaw, 10) : 0;

    if (utf8ByteLength(value) <= CHUNK_BYTE_LIMIT) {
      await SecureStore.setItemAsync(baseKey, value);
      if (Number.isFinite(previousCount) && previousCount > 0) {
        for (let i = 0; i < previousCount; i += 1) {
          await SecureStore.deleteItemAsync(`${baseKey}.__${i}`);
        }
        await SecureStore.deleteItemAsync(countKey);
      }
      return;
    }

    const chunks = splitByUtf8Bytes(value, CHUNK_BYTE_LIMIT);
    await SecureStore.deleteItemAsync(baseKey);
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i];
      if (chunk !== undefined) {
        await SecureStore.setItemAsync(`${baseKey}.__${i}`, chunk);
      }
    }
    await SecureStore.setItemAsync(countKey, String(chunks.length));

    if (Number.isFinite(previousCount) && previousCount > chunks.length) {
      for (let i = chunks.length; i < previousCount; i += 1) {
        await SecureStore.deleteItemAsync(`${baseKey}.__${i}`);
      }
    }
  },

  async removeItem(key: string): Promise<void> {
    const baseKey = sanitizeStoreKey(key);
    await deleteChunkSet(baseKey);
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
