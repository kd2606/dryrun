const HEALTH_URL = "https://dryrun-api.onrender.com/health";

export default {
  async scheduled(_event, _env, ctx) {
    ctx.waitUntil(
      (async () => {
        try {
          const response = await fetch(HEALTH_URL, { method: "GET" });
          console.log(`[dryrun-keepalive] GET ${HEALTH_URL} -> ${response.status}`);
          await response.body?.cancel();
        } catch (error) {
          console.error(`[dryrun-keepalive] Ping failed for ${HEALTH_URL}:`, error);
        }
      })(),
    );
  },
};
