from __future__ import annotations

import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.datastructures import Headers
from starlette.requests import Request

from app.core.config import Settings
from app.core.security import BoundedRateLimiter, JwtVerifier, extract_client_ip
from app.main import create_app
from app.repositories.task_store import InMemoryTaskStore
from app.schemas.attempts import AttemptSubmit

PRIVATE_FIELDS = {
    "test_code",
    "spot_bug_line",
    "spot_correct_option_id",
    "hints_json",
}
PRIVATE_SENTINELS = (
    "PRIVATE_SENTINEL_TEST_CODE_REG",
    "PRIVATE_SENTINEL_TEST_CODE_WEBHOOK",
    "PRIVATE_SENTINEL_TEST_CODE_SPOT",
    "PRIVATE_SENTINEL_TEST_CODE_ASYNC",
    "PRIVATE_SENTINEL_TEST_CODE_IDOR",
    "PRIVATE_SENTINEL_TEST_CODE_REV_REPORT",
    "PRIVATE_SENTINEL_TEST_CODE_PAYOUT",
    "PRIVATE_SENTINEL_TEST_CODE_CANCEL_ORDER",
    "PRIVATE_SENTINEL_TEST_CODE_VOID_INVOICE",
    "PRIVATE_SENTINEL_TEST_CODE_RACE",
    "PRIVATE_SENTINEL_TEST_CODE_NULL_SQL",
)
SPOT_TASK_ID = "11111111-1111-4111-8111-111111111103"
WORKBENCH_TASK_ID = "11111111-1111-4111-8111-111111111101"


def _make_hs256_token(
    secret: str,
    *,
    sub: str | None = None,
    audience: str = "authenticated",
    issuer: str | None = None,
    expires_delta: timedelta = timedelta(minutes=30),
    alg: str = "HS256",
) -> str:
    now = datetime.now(timezone.utc)
    claims: dict[str, Any] = {
        "sub": sub if sub is not None else str(uuid4()),
        "aud": audience,
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
        "role": "authenticated",
    }
    if issuer is not None:
        claims["iss"] = issuer
    return jwt.encode(claims, secret, algorithm=alg)


def _assert_no_private_task_keys(payload: Any) -> None:
    if isinstance(payload, dict):
        overlap = PRIVATE_FIELDS.intersection(payload.keys())
        assert not overlap, f"Leaked private task field(s): {overlap}"
        for value in payload.values():
            _assert_no_private_task_keys(value)
    elif isinstance(payload, list):
        for item in payload:
            _assert_no_private_task_keys(item)


def _assert_no_test_code_sentinels(text: str) -> None:
    for sentinel in PRIVATE_SENTINELS:
        assert sentinel not in text, f"Leaked private test sentinel: {sentinel}"


@pytest.fixture()
def test_secret() -> str:
    return secrets.token_hex(32)


@pytest.fixture()
def test_settings(test_secret: str) -> Settings:
    return Settings(
        _env_file=None,
        app_env="test",
        supabase_jwt_secret=test_secret,
        allowed_origins="http://localhost:3000",
        rate_limit_requests=60,
        rate_limit_window_seconds=60,
        rate_limit_max_clients=100,
        rate_limit_ai_requests=20,
    )


@pytest.fixture()
def client(test_settings: Settings) -> TestClient:
    app = create_app(test_settings, task_store=InMemoryTaskStore())
    return TestClient(app)


# ---------------------------------------------------------------------------
# 1. Health & security headers
# ---------------------------------------------------------------------------


def test_health_endpoint_returns_200_and_security_headers(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "env": "test"}
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["cache-control"] == "no-store"

    head_response = client.head("/health")
    assert head_response.status_code == 200
    assert head_response.content == b""
    assert head_response.headers["x-content-type-options"] == "nosniff"


# ---------------------------------------------------------------------------
# 2. Public task endpoints NEVER leak hidden fields
# ---------------------------------------------------------------------------


def test_list_tasks_and_filters_never_leak_answer_keys(client: TestClient) -> None:
    response = client.get("/v1/tasks")
    assert response.status_code == 200
    body = response.json()
    assert len(body["tasks"]) == 11
    _assert_no_private_task_keys(body)
    _assert_no_test_code_sentinels(response.text)

    spot_resp = client.get("/v1/tasks", params={"mode": "spot-the-bug", "stack": "node-sql"})
    assert spot_resp.status_code == 200
    spot_tasks = spot_resp.json()["tasks"]
    assert len(spot_tasks) == 5
    spot_by_slug = {task["slug"]: task for task in spot_tasks}
    assert "spot-sql-join-inflation" in spot_by_slug
    assert "spot-async-missing-await" in spot_by_slug
    assert "spot-sql-unscoped-update" in spot_by_slug
    assert "spot-race-check-then-act" in spot_by_slug
    assert "spot-null-sql-comparison" in spot_by_slug
    assert len(spot_by_slug["spot-sql-join-inflation"]["starter_code"].splitlines()) == 14
    assert "INNER JOIN order_items" in spot_by_slug["spot-sql-join-inflation"]["starter_code"].splitlines()[7]
    _assert_no_private_task_keys(spot_tasks)
    _assert_no_test_code_sentinels(spot_resp.text)

    wb_resp = client.get("/v1/tasks", params={"mode": "workbench"})
    assert wb_resp.status_code == 200
    wb_by_slug = {task["slug"]: task for task in wb_resp.json()["tasks"]}
    assert len(wb_by_slug) == 6
    assert wb_by_slug["retry-duplicate-registration"]["variant_of_task_id"] is None
    assert wb_by_slug["retry-duplicate-payment-webhook"]["variant_of_task_id"] == WORKBENCH_TASK_ID
    assert wb_by_slug["sql-join-revenue-inflation"]["variant_of_task_id"] is None
    assert (
        wb_by_slug["sql-join-payout-overcount"]["variant_of_task_id"]
        == "11111111-1111-4111-8111-111111111106"
    )
    assert wb_by_slug["auth-idor-order-cancel"]["variant_of_task_id"] is None
    assert (
        wb_by_slug["auth-idor-invoice-void"]["variant_of_task_id"]
        == "11111111-1111-4111-8111-111111111108"
    )


def test_get_task_by_slug_never_leaks_and_handles_missing(client: TestClient) -> None:
    response = client.get("/v1/tasks/spot-sql-join-inflation")
    assert response.status_code == 200
    _assert_no_private_task_keys(response.json())
    _assert_no_test_code_sentinels(response.text)
    assert len(response.json()["spot_options_json"]) == 3

    missing = client.get("/v1/tasks/does-not-exist")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "TASK_NOT_FOUND"


# ---------------------------------------------------------------------------
# 3. Authentication & JWT hardening (HS256 + ES256 + invalid tokens)
# ---------------------------------------------------------------------------


def test_protected_routes_reject_missing_and_invalid_tokens(
    client: TestClient, test_secret: str
) -> None:
    payload = {"task_id": SPOT_TASK_ID}
    other_secret = secrets.token_hex(32)

    bad_headers: list[dict[str, str]] = [
        {},
        {"Authorization": "Basic abc123"},
        {"Authorization": "Bearer not-a-jwt"},
        {"Authorization": f"Bearer {_make_hs256_token(other_secret)}"},
        {
            "Authorization": f"Bearer {_make_hs256_token(test_secret, expires_delta=timedelta(minutes=-5))}"
        },
        {"Authorization": f"Bearer {_make_hs256_token(test_secret, audience='wrong-aud')}"},
        {"Authorization": f"Bearer {_make_hs256_token(test_secret, sub='not-a-uuid')}"},
        {"Authorization": f"Bearer {jwt.encode({'sub': str(uuid4()), 'aud': 'authenticated', 'exp': int((datetime.now(timezone.utc) + timedelta(minutes=10)).timestamp())}, None, algorithm='none')}"},
    ]

    for headers in bad_headers:
        resp = client.post("/v1/attempts", json=payload, headers=headers)
        assert resp.status_code == 401, f"Expected 401 for headers={headers!r}, got {resp.status_code}"
        assert resp.json()["error"]["code"] == "UNAUTHORIZED"


def test_protected_routes_accept_valid_hs256_and_es256_tokens(
    client: TestClient, test_secret: str
) -> None:
    user_id = str(uuid4())
    hs_token = _make_hs256_token(test_secret, sub=user_id)
    resp = client.post(
        "/v1/attempts",
        json={"task_id": SPOT_TASK_ID},
        headers={"Authorization": f"Bearer {hs_token}"},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["user_id"] == user_id
    assert data["task_id"] == SPOT_TASK_ID
    assert data["status"] == "in_progress"
    assert data["hints_used_count"] == 0

    # Verify ES256 asymmetric verification path with ephemeral EC P-256 keypair.
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key()
    es_settings = Settings(
        _env_file=None,
        app_env="test",
        supabase_jwt_secret=test_secret,
        allowed_origins="http://localhost:3000",
    )
    verifier = JwtVerifier(
        jwt_secret=None,
        es256_public_key=public_key,
        audience="authenticated",
    )
    es_client = TestClient(
        create_app(es_settings, task_store=InMemoryTaskStore(), jwt_verifier=verifier)
    )
    now = datetime.now(timezone.utc)
    es_token = jwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(minutes=15)).timestamp()),
        },
        private_key,
        algorithm="ES256",
    )
    es_resp = es_client.post(
        "/v1/attempts",
        json={"task_id": SPOT_TASK_ID},
        headers={"Authorization": f"Bearer {es_token}"},
    )
    assert es_resp.status_code == 201


def test_cross_user_attempt_access_is_blocked(client: TestClient, test_secret: str) -> None:
    user_a_headers = {"Authorization": f"Bearer {_make_hs256_token(test_secret)}"}
    user_b_headers = {"Authorization": f"Bearer {_make_hs256_token(test_secret)}"}

    created = client.post(
        "/v1/attempts", json={"task_id": SPOT_TASK_ID}, headers=user_a_headers
    )
    assert created.status_code == 201
    attempt_id = created.json()["id"]

    spot_idor = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 8, "selected_option_id": "opt_join_fanout"},
        headers=user_b_headers,
    )
    assert spot_idor.status_code == 404

    hint_idor = client.post(
        f"/v1/attempts/{attempt_id}/hints",
        json={"hint_level": 1},
        headers=user_b_headers,
    )
    assert hint_idor.status_code == 404


# ---------------------------------------------------------------------------
# 4. Payload validation caps (422) without echoing oversized input
# ---------------------------------------------------------------------------


def test_oversized_and_malformed_payloads_return_422(
    client: TestClient, test_secret: str
) -> None:
    # Verify schema cap on code_submitted (<= 20,000 chars)
    oversized_code = "x" * 20_001
    with pytest.raises(ValidationError):
        AttemptSubmit(code_submitted=oversized_code)

    headers = {"Authorization": f"Bearer {_make_hs256_token(test_secret)}"}
    created = client.post("/v1/attempts", json={"task_id": SPOT_TASK_ID}, headers=headers)
    attempt_id = created.json()["id"]

    # Oversized explanation_text (> 2,000 chars)
    huge_explanation = "a" * 2_001
    resp = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={
            "selected_line": 8,
            "selected_option_id": "opt_join_fanout",
            "explanation_text": huge_explanation,
        },
        headers=headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"
    assert huge_explanation not in resp.text

    # Extra unknown field rejected by extra="forbid"
    extra_resp = client.post(
        "/v1/attempts",
        json={"task_id": SPOT_TASK_ID, "tests_passed": True},
        headers=headers,
    )
    assert extra_resp.status_code == 422

    # Malformed UUID
    bad_uuid = client.post(
        "/v1/attempts",
        json={"task_id": "not-a-uuid"},
        headers=headers,
    )
    assert bad_uuid.status_code == 422


# ---------------------------------------------------------------------------
# 5. Sequential hint progression (1 -> 2 -> 3)
# ---------------------------------------------------------------------------


def test_sequential_hint_progression_and_validation(
    client: TestClient, test_secret: str
) -> None:
    headers = {"Authorization": f"Bearer {_make_hs256_token(test_secret)}"}
    created = client.post("/v1/attempts", json={"task_id": SPOT_TASK_ID}, headers=headers)
    assert created.status_code == 201
    attempt_id = created.json()["id"]

    # Invalid levels return 422
    for invalid_level in (0, 4, -1, "1x"):
        bad = client.post(
            f"/v1/attempts/{attempt_id}/hints",
            json={"hint_level": invalid_level},
            headers=headers,
        )
        assert bad.status_code == 422

    # Skipping directly to hint 2 or 3 returns 409
    skip_2 = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 2}, headers=headers
    )
    assert skip_2.status_code == 409
    assert skip_2.json()["error"]["code"] == "HINT_SEQUENCE_VIOLATION"

    # Unlock 1 -> replay 1 (idempotent) -> try skip to 3 (409) -> unlock 2 -> unlock 3
    h1 = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 1}, headers=headers
    )
    assert h1.status_code == 200
    assert h1.json()["hint_level"] == 1
    assert h1.json()["hints_used_count"] == 1

    h1_replay = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 1}, headers=headers
    )
    assert h1_replay.status_code == 200
    assert h1_replay.json()["hint_text"] == h1.json()["hint_text"]
    assert h1_replay.json()["hints_used_count"] == 1

    skip_3 = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 3}, headers=headers
    )
    assert skip_3.status_code == 409

    h2 = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 2}, headers=headers
    )
    assert h2.status_code == 200
    assert h2.json()["hint_level"] == 2
    assert h2.json()["hints_used_count"] == 2

    h3 = client.post(
        f"/v1/attempts/{attempt_id}/hints", json={"hint_level": 3}, headers=headers
    )
    assert h3.status_code == 200
    assert h3.json()["hint_level"] == 3
    assert h3.json()["hints_used_count"] == 3
    assert len({h1.json()["hint_text"], h2.json()["hint_text"], h3.json()["hint_text"]}) == 3


# ---------------------------------------------------------------------------
# 6. Deterministic spot-the-bug evaluation
# ---------------------------------------------------------------------------


def test_spot_the_bug_deterministic_pass_fail(
    client: TestClient, test_secret: str
) -> None:
    headers = {"Authorization": f"Bearer {_make_hs256_token(test_secret)}"}
    attempt_id = client.post(
        "/v1/attempts", json={"task_id": SPOT_TASK_ID}, headers=headers
    ).json()["id"]

    # Wrong line and wrong option
    both_wrong = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 4, "selected_option_id": "opt_nullish_coalesce"},
        headers=headers,
    )
    assert both_wrong.status_code == 200
    assert both_wrong.json()["correct"] is False
    assert both_wrong.json()["line_correct"] is False
    assert both_wrong.json()["option_correct"] is False
    assert both_wrong.json()["attempt"]["status"] == "failed"
    assert "spot_bug_line" not in both_wrong.text
    assert "spot_correct_option_id" not in both_wrong.text

    # Right line, wrong option
    line_only = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 8, "selected_option_id": "opt_missing_group_by_id"},
        headers=headers,
    )
    assert line_only.status_code == 200
    assert line_only.json()["correct"] is False
    assert line_only.json()["line_correct"] is True
    assert line_only.json()["option_correct"] is False

    # Wrong line, right option
    option_only = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 5, "selected_option_id": "opt_join_fanout"},
        headers=headers,
    )
    assert option_only.status_code == 200
    assert option_only.json()["correct"] is False
    assert option_only.json()["line_correct"] is False
    assert option_only.json()["option_correct"] is True

    # Right line and right option -> passed
    passed = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={
            "selected_line": 8,
            "selected_option_id": "opt_join_fanout",
            "explanation_text": "1:N join multiplies orders rows before SUM runs.",
        },
        headers=headers,
    )
    assert passed.status_code == 200
    body = passed.json()
    assert body["correct"] is True
    assert body["line_correct"] is True
    assert body["option_correct"] is True
    assert body["attempt"]["status"] == "passed"
    assert body["attempt"]["tests_passed"] is True
    assert body["attempt"]["completed_at"] is not None

    # Invalid option id & out-of-range line
    bad_opt = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 8, "selected_option_id": "opt_nonexistent"},
        headers=headers,
    )
    assert bad_opt.status_code == 400
    assert bad_opt.json()["error"]["code"] == "INVALID_SPOT_OPTION"

    bad_line = client.post(
        f"/v1/attempts/{attempt_id}/spot",
        json={"selected_line": 99, "selected_option_id": "opt_join_fanout"},
        headers=headers,
    )
    assert bad_line.status_code == 400
    assert bad_line.json()["error"]["code"] == "INVALID_LINE_NUMBER"

    # Calling /spot on a workbench task is rejected cleanly
    wb_attempt_id = client.post(
        "/v1/attempts", json={"task_id": WORKBENCH_TASK_ID}, headers=headers
    ).json()["id"]
    wrong_mode = client.post(
        f"/v1/attempts/{wb_attempt_id}/spot",
        json={"selected_line": 1, "selected_option_id": "opt_join_fanout"},
        headers=headers,
    )
    assert wrong_mode.status_code == 400
    assert wrong_mode.json()["error"]["code"] == "INVALID_TASK_MODE"


# ---------------------------------------------------------------------------
# 7. Fail-fast config, bounded rate limiter & safe IP extraction
# ---------------------------------------------------------------------------


def test_settings_fail_fast_outside_test_env() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, app_env="production")

    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            app_env="production",
            supabase_url="https://example.supabase.co",
            supabase_service_role_key="service-role-key",
            supabase_jwt_secret="jwt-secret",
            allowed_origins="*",
        )


def test_settings_jwks_url_auto_defaults_and_preserves_explicit_override() -> None:
    auto = Settings(
        _env_file=None,
        app_env="production",
        supabase_url="https://example.supabase.co/",
        supabase_service_role_key="service-role-key",
        supabase_jwks_url="",
        allowed_origins="https://dryrun.app",
    )
    assert auto.supabase_jwks_url == "https://example.supabase.co/auth/v1/.well-known/jwks.json"
    assert auto.supabase_jwt_issuer == "https://example.supabase.co/auth/v1"

    explicit = Settings(
        _env_file=None,
        app_env="staging",
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="service-role-key",
        supabase_jwks_url="https://jwks.example.com/keys.json/",
        allowed_origins="https://staging.dryrun.app",
    )
    assert explicit.supabase_jwks_url == "https://jwks.example.com/keys.json"

    test_only = Settings(
        _env_file=None,
        app_env="test",
        supabase_jwt_secret="test-secret",
    )
    assert test_only.supabase_jwks_url is None


def test_rate_limiter_bounded_lru_and_429(test_settings: Settings) -> None:
    now = [100.0]
    limiter = BoundedRateLimiter(
        max_requests=2,
        window_seconds=60,
        max_clients=3,
        clock=lambda: now[0],
    )
    assert limiter.check("1.1.1.1")[0] is True
    assert limiter.check("2.2.2.2")[0] is True
    assert limiter.check("3.3.3.3")[0] is True
    assert limiter.client_count == 3
    # Adding 4th client evicts LRU (1.1.1.1), keeping size strictly bounded.
    assert limiter.check("4.4.4.4")[0] is True
    assert limiter.client_count == 3

    limited_client = TestClient(
        create_app(test_settings, task_store=InMemoryTaskStore(), rate_limiter=limiter)
    )
    assert limited_client.get("/health").status_code == 200
    assert limited_client.get("/health").status_code == 200
    blocked = limited_client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert blocked.headers["access-control-expose-headers"] == "Retry-After"
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "RATE_LIMITED"
    assert int(blocked.headers["retry-after"]) >= 1

    # Advance past window -> requests succeed again.
    now[0] += 61.0
    assert limited_client.get("/health").status_code == 200


def test_safe_client_ip_extraction_ignores_spoofed_xff() -> None:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/health",
        "headers": Headers({"x-forwarded-for": "203.0.113.9, 198.51.100.42"}).raw,
        "client": ("10.0.0.1", 12345),
    }
    req = Request(scope)
    # Default trusted_proxy_count=0 ignores XFF entirely.
    assert extract_client_ip(req, trusted_proxy_count=0) == "10.0.0.1"
    # With 1 trusted reverse proxy, uses the rightmost appended IP, not spoofed first IP.
    assert extract_client_ip(req, trusted_proxy_count=1) == "198.51.100.42"
    # Malformed XFF falls back safely to direct peer.
    bad_scope = dict(scope)
    bad_scope["headers"] = Headers({"x-forwarded-for": "spoofed, 198.51.100.42"}).raw
    assert extract_client_ip(Request(bad_scope), trusted_proxy_count=1) == "10.0.0.1"


def test_uuid_sanity() -> None:
    assert UUID(SPOT_TASK_ID) != UUID(WORKBENCH_TASK_ID)
    assert time.monotonic() >= 0
