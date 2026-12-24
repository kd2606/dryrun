from __future__ import annotations

import os
import secrets

# Set ephemeral test environment before app.main is imported so module-level
# create_app() runs safely in test mode without hardcoding secrets in source.
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("SUPABASE_JWT_SECRET", secrets.token_hex(32))
os.environ.setdefault("ALLOWED_ORIGINS", "http://localhost:3000")
