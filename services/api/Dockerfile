# Hardened production container for DryRun FastAPI + isolated Node.js 24 LTS runner
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Install Node.js 24 LTS (>= 24.0 for parity with local dev, node:sqlite, node:test, and --permission),
# then remove bootstrap packages to keep the runtime image minimal.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && node -e "const [maj] = process.versions.node.split('.').map(Number); if (maj < 24) { console.error('Unsupported Node version:', process.versions.node); process.exit(1); } console.log('Verified Node.js', process.versions.node);" \
    && apt-get purge -y --auto-remove curl gnupg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Run API and sandboxed Node subprocesses strictly as a non-root user.
RUN groupadd --system dryrun \
    && useradd --system --gid dryrun --home-dir /home/dryrun --create-home --shell /usr/sbin/nologin dryrun

COPY --chown=dryrun:dryrun app ./app

USER dryrun

# Build-time sandbox self-test: prove node:test + node:sqlite passes in-process
# and child_process stays blocked under --permission on the target Linux image.
RUN python -c 'import json; from app.services.runner import run_node_tests; ok = run_node_tests(code_submitted="const { DatabaseSync } = require(\"node:sqlite\"); module.exports = { check: () => new DatabaseSync(\":memory:\").prepare(\"SELECT 1 AS v\").get().v };", test_code="const test = require(\"node:test\"); const assert = require(\"node:assert/strict\"); const { check } = require(\"./solution\"); test(\"sqlite\", () => assert.equal(check(), 1));", timeout_seconds=5.0); assert ok.tests_passed and ok.passed_count == 1 and ok.failed_count == 0, ok; cp = run_node_tests(code_submitted="const cp = require(\"node:child_process\"); module.exports = { boom: () => cp.execSync(\"echo PWNED\") };", test_code="const test = require(\"node:test\"); const { boom } = require(\"./solution\"); test(\"cp\", () => boom());", timeout_seconds=5.0); blob = json.dumps(cp.model_dump(mode="json")); assert (not cp.tests_passed) and ("ERR_ACCESS_DENIED" in blob or "Access to this API has been restricted" in blob) and "PWNED" not in blob, cp; print("Sandbox self-test PASSED:", ok.duration_ms, "ms")'

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.environ.get('PORT', '8000'); urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=3).read()"

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers"]
