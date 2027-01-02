import { test } from "node:test";
import assert from "node:assert/strict";
import { DryRunApiClient, DryRunApiError } from "../dist/index.js";

const client = (fetchImpl, timeoutMs = 1000) =>
  new DryRunApiClient({ baseUrl: "https://mock.invalid", fetchImpl, timeoutMs });

for (const status of [200, 503]) {
  test(`deadline covers stalled HTTP ${status} body even if the reader ignores abort`, async () => {
    let signal;
    let reading = false;
    const api = client(async (_, init) => {
      signal = init.signal;
      return {
        ok: status === 200, status,
        text() {
          reading = true;
          return new Promise(() => {});
        },
      };
    }, 25);
    await assert.rejects(api.getHealth(), { code: "TIMEOUT", category: "timeout" });
    assert.ok(reading && signal.aborted);
  });
}

test("caller cancellation during a body read wins over transport errors", async () => {
  const caller = new AbortController();
  const api = client(async (_, { signal }) => ({
    text: () => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new TypeError("closed")));
      caller.abort();
    }),
  }));
  await assert.rejects(api.getHealth(caller.signal), { category: "cancelled" });
});

test("pre-cancelled requests never fetch, completed requests detach listeners", async () => {
  let signal;
  const api = client(async (_, init) => {
    signal = init.signal;
    return Response.json({ status: "ok", env: "test" });
  });
  await assert.rejects(api.getHealth(AbortSignal.abort()), { code: "CANCELLED" });
  assert.equal(signal, undefined);
  const caller = new AbortController();
  assert.equal((await api.getHealth(caller.signal)).status, "ok");
  caller.abort();
  assert.equal(signal.aborted, false);
});

test("network and invalid success responses stay distinct", async () => {
  await assert.rejects(client(async () => { throw new TypeError(); }).getHealth(),
    { category: "network", status: 0 });
  await assert.rejects(client(async () => Response.json({})).getHealth(),
    { category: "contract", code: "INVALID_RESPONSE" });
});

test("429 retains API details and seconds or HTTP-date, including non-JSON errors", async () => {
  const api = client(async () => Response.json({
    error: { code: "RATE_LIMITED", message: "Slow down", details: "quota" },
  }, { status: 429, headers: { "Retry-After": "12" } }));
  await assert.rejects(api.getHealth(), {
    category: "http", status: 429, code: "RATE_LIMITED", details: "quota", retryAfterSeconds: 12,
  });
  const date = new Date(Date.now() + 60_000).toUTCString();
  const unavailable = client(async () => new Response("Busy", {
    status: 429, headers: { "Retry-After": date },
  }));
  await assert.rejects(unavailable.getHealth(), error =>
    error instanceof DryRunApiError && error.retryAfterSeconds > 0 && error.retryAfterSeconds <= 60
  );
});
