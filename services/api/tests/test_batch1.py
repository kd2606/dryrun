"""Batch 1 regressions. Grading is stubbed here, real Node runs live in test_sprint1b."""

import asyncio
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import UUID

import httpx
import pytest
from app.repositories.task_store import SupabaseTaskStore
from app.routers import attempts
from app.schemas.attempts import TestRunResult as RunResult
from app.services.ai_evaluator import AiEvaluator

from tests.test_sprint1b import (
    TASK_1_ID,
    TASK_2_ID,
    _auth_header,
    _build_client,
    _make_gemini_response,
)


@pytest.fixture
def api(monkeypatch):
    def grade(*, code_submitted, test_code):
        passed = code_submitted == "passing"
        return RunResult(
            tests_passed=passed,
            passed_count=int(passed),
            failed_count=int(not passed),
            timed_out=False,
            duration_ms=1,
            test_cases=[],
        )

    monkeypatch.setattr(attempts, "run_node_tests", grade)
    secret = secrets.token_hex(32)
    with _build_client(secret) as client:
        client.headers.update(_auth_header(secret))
        yield client


def create(api, task=TASK_1_ID):
    response = api.post("/v1/attempts", json={"task_id": task})
    assert response.status_code == 201
    return response.json()["id"]


def submit(api, attempt_id, code="passing"):
    response = api.post(f"/v1/attempts/{attempt_id}/submit", json={"code_submitted": code})
    assert response.status_code == 200
    return response.json()["attempt"]


def pair(api):
    return {
        "baseline_attempt_id": submit(api, create(api))["id"],
        "variant_attempt_id": submit(api, create(api, TASK_2_ID))["id"],
    }


def test_retry_forks_only_after_pass_and_keeps_help_without_old_review(api):
    original = create(api)
    assert submit(api, original, "first failure")["id"] == original
    url = f"/v1/attempts/{original}"
    assert api.post(url + "/hints", json={"hint_level": 1}).status_code == 200
    assert submit(api, original)["id"] == original
    assert api.post(url + "/explain", json={"explanation_text": "A retry."}).status_code == 200
    before = api.get(url).json()
    retry = submit(api, original, "second failure")
    assert retry["id"] != original and not retry["tests_passed"]
    assert retry["completed_at"] is None
    assert retry["explanation_text"] is retry["explanation_feedback_json"] is None
    assert api.get(url).json() == before
    assert retry["hints_used_count"] == 1
    inherited = api.get("/v1/attempts/" + retry["id"]).json()["unlocked_hints"]
    assert inherited == [{**before["unlocked_hints"][0], "attempt_id": retry["id"]}]


def test_completed_spot_attempt_keeps_original_grade(api):
    task = api.get("/v1/tasks/spot-sql-join-inflation").json()
    original = create(api, task["id"])
    url = f"/v1/attempts/{original}"
    answer = {"selected_line": 8, "selected_option_id": "opt_join_fanout"}
    first = api.post(url + "/spot", json=answer).json()
    retry = api.post(url + "/spot", json={**answer, "selected_line": 1}).json()
    assert first["correct"] and not retry["correct"]
    assert retry["attempt"]["id"] != original
    assert api.get(url).json()["tests_passed"]


def test_public_snapshot_survives_retries_reviews_deactivation_and_duplicate_create(api):
    payload = pair(api)
    card = api.post("/v1/proofs", json=payload).json()
    assert "No variant explanation" in card["verification_note"]
    proof = card["proof"]
    assert "evidence_snapshot" not in proof
    assert "code_diff" not in card["baseline"]
    path = "/v1/proofs/public/" + proof["share_slug"]
    visibility = f"/v1/proofs/{proof['id']}/visibility"
    assert api.get(path).status_code == 404
    assert api.patch(visibility, json={"is_public": True}).status_code == 200
    before = api.get(path).json()
    variant = payload["variant_attempt_id"]
    assert (
        api.post(
            f"/v1/attempts/{variant}/explain", json={"explanation_text": "later review"}
        ).status_code
        == 200
    )
    assert api.post(f"/v1/attempts/{variant}/hints", json={"hint_level": 1}).status_code == 200
    assert submit(api, variant, "broken")["id"] != variant
    store = api.app.state.task_store
    task = store.get_task_by_id(UUID(TASK_2_ID))
    store._tasks_by_id[task.id] = replace(task, is_active=False, title="Changed")
    assert api.get(path).json() == before
    duplicate = api.post("/v1/proofs", json=payload).json()
    assert duplicate == {**card, "proof": {**proof, "is_public": True}}
    assert len(api.get("/v1/proofs").json()["proofs"]) == 1
    assert api.patch(visibility, json={"is_public": False}).status_code == 200
    assert api.get(path).status_code == 404


def test_concurrent_proof_creation_and_supabase_conflict_recover_same_card(api):
    payload = pair(api)
    with ThreadPoolExecutor(max_workers=2) as pool:
        cards = list(pool.map(lambda _: api.post("/v1/proofs", json=payload).json(), range(2)))
    assert cards[0] == cards[1]
    store = api.app.state.task_store
    proof = store.get_public_proof_by_slug(share_slug=cards[0]["proof"]["share_slug"])
    assert proof is None
    saved = store.get_proof_record_for_user(
        proof_id=UUID(cards[0]["proof"]["id"]), user_id=UUID(cards[0]["proof"]["user_id"])
    )
    assert saved.evidence_snapshot.baseline.test_summary.passed_count == 1
    calls = []

    def upstream(request):
        calls.append(request.method)
        if request.method == "POST":
            return httpx.Response(409)
        return httpx.Response(200, json=[saved.model_dump(mode="json")])

    db = mock_store(upstream)
    winner = db.create_proof_record(
        user_id=saved.user_id,
        concept_tag=saved.concept_tag,
        baseline_attempt_id=saved.baseline_attempt_id,
        variant_attempt_id=saved.variant_attempt_id,
        share_slug="different",
        evidence_snapshot=saved.evidence_snapshot,
    )
    assert winner == saved
    assert calls == ["POST", "GET"]
    db.close()


def test_hint_replay_and_resume_do_not_call_ai_again(api, monkeypatch):
    released = []

    def adapt(**kwargs):
        released.append(kwargs["hint_level"])
        return f"Personalized hint {len(released)}", "ai_adapted"

    monkeypatch.setattr(api.app.state.ai_evaluator, "adapt_hint_with_source", adapt)
    url = f"/v1/attempts/{create(api)}"
    first = api.post(url + "/hints", json={"hint_level": 1, "current_code": "one"}).json()
    second = api.post(url + "/hints", json={"hint_level": 2, "current_code": "two"}).json()
    replay = api.post(url + "/hints", json={"hint_level": 1, "current_code": "new"}).json()
    assert replay == {**first, "hints_used_count": 2}
    assert api.get(url).json()["unlocked_hints"] == [replay, second]
    assert "unlocked_hints" not in api.get("/v1/attempts").json()["attempts"][0]
    resumed = api.get("/v1/attempts?include_hints=true").json()["attempts"][0]
    assert resumed["unlocked_hints"] == [replay, second]
    assert released == [1, 2]


@pytest.mark.parametrize(
    "method", ["get_attempt_for_user", "get_task_by_id", "update_code_submission"]
)
def test_health_responds_while_submission_waits_for_repository(api, monkeypatch, method):
    url = f"/v1/attempts/{create(api)}/submit"
    store = api.app.state.task_store
    original = getattr(store, method)
    started, release, timed_out = threading.Event(), threading.Event(), threading.Event()

    def slow(*args, **kwargs):
        started.set()
        if not release.wait(5):
            timed_out.set()
        return original(*args, **kwargs)

    monkeypatch.setattr(store, method, slow)

    async def check():
        # Both requests on one event loop. The health response must unblock the write.
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api.app), base_url="http://test"
        ) as client:
            submission = asyncio.create_task(
                client.post(
                    url,
                    headers={"Authorization": api.headers["Authorization"]},
                    json={"code_submitted": "passing"},
                )
            )
            try:
                assert await asyncio.to_thread(started.wait, 5)
                assert (await asyncio.wait_for(client.get("/health"), 3)).status_code == 200
                assert not timed_out.is_set() and not submission.done()
            finally:
                release.set()
                result = await submission
            assert result.status_code == 200

    asyncio.run(check())


@pytest.mark.parametrize(
    "text,method", [("   ", "deterministic_fallback"), (" Good ", "automated_ai")]
)
def test_whitespace_feedback_falls_back_and_proof_note_matches(api, monkeypatch, text, method):
    def upstream(request):
        return _make_gemini_response(
            {
                "verdict": "solid",
                "root_cause_identified": True,
                "fix_mechanism_clear": True,
                "feedback": text,
            }
        )

    with httpx.Client(transport=httpx.MockTransport(upstream)) as http:
        evaluator = AiEvaluator(api_key="test", http_client=http)
        monkeypatch.setattr(api.app.state, "ai_evaluator", evaluator)
        payload = pair(api)
        response = api.post(
            f"/v1/attempts/{payload['variant_attempt_id']}/explain",
            json={"explanation_text": "Retry caused duplicate inserts."},
        )
        assert response.status_code == 200
        feedback = response.json()["explanation_feedback"]
        assert feedback["evaluation_method"] == method
        note = api.post("/v1/proofs", json=payload).json()["verification_note"]
        if method == "automated_ai":
            assert feedback["feedback"] == "Good" and "AI reviewed" in note
        else:
            assert "deterministic fallback" in note


def mock_store(handler):
    store = SupabaseTaskStore(supabase_url="https://mock.invalid", service_role_key="test")
    store.close()
    store._client = httpx.Client(transport=httpx.MockTransport(handler))
    return store


@pytest.mark.parametrize(
    "path,body",
    [
        ("/v1/tasks", b"not-json"),
        ("/v1/tasks", b'[{"id": "malformed"}]'),
        ("/v1/attempts", b'[{"status": "bad"}]'),
        ("/v1/attempts?include_hints=true", b'[{"unlocked_hints": null}]'),
        ("/v1/proofs", b'{"upstream": "wrong shape"}'),
        ("/v1/proofs/public/archived", b'[{"evidence_snapshot": {}}]'),
    ],
)
def test_bad_supabase_response_is_structured_502(api, monkeypatch, path, body):
    store = mock_store(lambda request: httpx.Response(200, content=body))
    monkeypatch.setattr(api.app.state, "task_store", store)
    response = api.get(path)
    assert response.status_code == 502
    assert response.json() == {
        "error": {
            "code": "UPSTREAM_ERROR",
            "message": "Upstream data service is temporarily unavailable.",
        }
    }
    store.close()


def test_concurrent_submissions_preserve_both_passing_grades(api):
    original = create(api)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: submit(api, original), range(2)))
    ids = {a["id"] for a in results}
    assert original in ids and len(ids) == 2
    assert all(a["tests_passed"] and a["started_at"] <= a["completed_at"] for a in results)


def test_supabase_hint_release_and_embedded_resume(api):
    original = create(api)
    url = f"/v1/attempts/{original}"
    hint = api.post(url + "/hints", json={"hint_level": 1}).json()
    row = api.get(url).json()
    del row["unlocked_hints"][0]["hints_used_count"]
    calls = []

    def handler(request):
        calls.append(request.url.path)
        if request.method == "POST":
            return httpx.Response(200, json=[hint])
        assert "unlocked_hints:hint_logs" in request.url.params["select"]
        return httpx.Response(200, json=[row])

    db = mock_store(handler)
    try:
        user = UUID(row["user_id"])
        saved = db.record_hint_log(
            attempt_id=UUID(original),
            user_id=user,
            hint_level=1,
            hint_text=hint["hint_text"],
            hint_source=hint["hint_source"],
        )
        resumed = db.list_attempts_for_user(user_id=user, include_hints=True)
        assert resumed[0].unlocked_hints == [saved]
        assert calls == ["/rest/v1/rpc/release_hint", "/rest/v1/attempts"]
    finally:
        db.close()
