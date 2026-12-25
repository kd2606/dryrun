# Hardened production container for DryRun FastAPI + isolated Node.js 22 LTS runner
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Install Node.js 22 LTS (>= 22.13 required for node:sqlite, node:test, and --permission),
# then remove bootstrap packages to keep the runtime image minimal.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && node -e "const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 13)) { console.error('Unsupported Node version:', process.versions.node); process.exit(1); } console.log('Verified Node.js', process.versions.node);" \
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

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.environ.get('PORT', '8000'); urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=3).read()"

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers"]
