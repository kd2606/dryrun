from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from app.schemas.common import Difficulty, Stack, TaskMode
from app.schemas.tasks import SpotOption, TaskPublic

_SEED_CREATED_AT = datetime(2026, 12, 24, 0, 0, 0, tzinfo=timezone.utc)


@dataclass(frozen=True, slots=True)
class TaskInternal:
    """Internal task record including private grading assertions and hints."""

    id: UUID
    slug: str
    title: str
    stack: Stack
    mode: TaskMode
    concept_tag: str
    difficulty: Difficulty
    scenario_md: str
    starter_code: str
    test_code: str
    spot_bug_line: int | None
    spot_options_json: tuple[SpotOption, ...] | None
    spot_correct_option_id: str | None
    hints_json: tuple[str, str, str]
    variant_of_task_id: UUID | None
    is_active: bool
    created_at: datetime

    def to_public(self) -> TaskPublic:
        """Project only public fields; private grading data is never serialized."""
        return TaskPublic(
            id=self.id,
            slug=self.slug,
            title=self.title,
            stack=self.stack,
            mode=self.mode,
            concept_tag=self.concept_tag,
            difficulty=self.difficulty,
            scenario_md=self.scenario_md,
            starter_code=self.starter_code,
            spot_options_json=list(self.spot_options_json) if self.spot_options_json else None,
            variant_of_task_id=self.variant_of_task_id,
            is_active=self.is_active,
            created_at=self.created_at,
        )


def build_seed_tasks() -> tuple[TaskInternal, ...]:
    """In-memory mirror of supabase/seed.sql for isolated unit tests."""
    task_1_id = UUID("11111111-1111-4111-8111-111111111101")
    task_2_id = UUID("11111111-1111-4111-8111-111111111102")
    task_3_id = UUID("11111111-1111-4111-8111-111111111103")

    task_1 = TaskInternal(
        id=task_1_id,
        slug="retry-duplicate-registration",
        title="Fix Duplicate Student Registrations on Network Retry",
        stack="node-sql",
        mode="workbench",
        concept_tag="idempotency",
        difficulty="medium",
        scenario_md=(
            "### Incident Report\n"
            "Campus placement students submit `POST /students/register` from flaky mobile connections. "
            "When the client times out before receiving the `201` response, its HTTP library retries "
            "the request with the **exact same `request_id`**.\n\n"
            "Our SQLite handler currently inserts a brand-new row on every retry, leaving duplicate "
            "student registrations in the table and corrupting downstream interview slot counts."
        ),
        starter_code=(
            "function registerStudent(db, payload) {\n"
            "  const { request_id: requestId, email, full_name: fullName } = payload ?? {};\n"
            "  if (!requestId || !email || !fullName) {\n"
            "    const err = new Error('request_id, email, and full_name are required');\n"
            "    err.status = 400;\n"
            "    throw err;\n"
            "  }\n"
            "  const normalizedEmail = String(email).trim().toLowerCase();\n"
            "  const normalizedName = String(fullName).trim();\n"
            "  const info = db\n"
            "    .prepare('INSERT INTO registrations (request_id, email, full_name) VALUES (?, ?, ?)')\n"
            "    .run(requestId, normalizedEmail, normalizedName);\n"
            "  const student = db\n"
            "    .prepare('SELECT id, request_id, email, full_name, created_at FROM registrations WHERE id = ?')\n"
            "    .get(info.lastInsertRowid);\n"
            "  return { status: 201, duplicate: false, student };\n"
            "}\n"
            "module.exports = { registerStudent };"
        ),
        test_code="assert.equal(retry.status, 200); // PRIVATE_SENTINEL_TEST_CODE_REG",
        spot_bug_line=None,
        spot_options_json=None,
        spot_correct_option_id=None,
        hints_json=(
            "A SELECT-then-INSERT in JavaScript still races across concurrent requests. Which database constraint guarantees a single row per request_id even after a process restart?",
            "Add a UNIQUE index on registrations(request_id) and use an atomic INSERT ... ON CONFLICT(request_id) DO NOTHING statement instead of a blind INSERT.",
            "After running INSERT INTO registrations (request_id, email, full_name) VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING, check info.changes. If info.changes === 0, query the existing row by request_id; throw status = 409 if email or full_name differs, otherwise return { status: 200, duplicate: true, student }.",
        ),
        variant_of_task_id=None,
        is_active=True,
        created_at=_SEED_CREATED_AT,
    )

    task_2 = TaskInternal(
        id=task_2_id,
        slug="retry-duplicate-payment-webhook",
        title="Prevent Double-Credit on Replayed Payment Webhook",
        stack="node-sql",
        mode="workbench",
        concept_tag="idempotency",
        difficulty="hard",
        scenario_md=(
            "### Incident Report\n"
            "Our payment provider guarantees **at-least-once delivery** for `payment.captured` webhooks. "
            "When our endpoint responds slowly, the gateway replays the same `event_id`.\n\n"
            "Currently, `handlePaymentWebhook` appends to `wallet_ledger` and increments "
            "`wallets.balance_paise` outside a transaction and without deduplicating `event_id`."
        ),
        starter_code=(
            "function handlePaymentWebhook(db, event) {\n"
            "  const { event_id: eventId, user_id: userId, amount_paise: amountPaise } = event ?? {};\n"
            "  if (!eventId || !userId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {\n"
            "    const err = new Error('event_id, user_id, and positive integer amount_paise are required');\n"
            "    err.status = 400;\n"
            "    throw err;\n"
            "  }\n"
            "  db.prepare('UPDATE wallets SET balance_paise = balance_paise + ? WHERE user_id = ?').run(amountPaise, userId);\n"
            "  db.prepare('INSERT INTO wallet_ledger (event_id, user_id, amount_paise) VALUES (?, ?, ?)').run(eventId, userId, amountPaise);\n"
            "  const wallet = db.prepare('SELECT balance_paise FROM wallets WHERE user_id = ?').get(userId);\n"
            "  return { status: 200, duplicate: false, balance_paise: wallet ? wallet.balance_paise : 0 };\n"
            "}\n"
            "module.exports = { handlePaymentWebhook };"
        ),
        test_code="assert.equal(replay.balance_paise, 15000); // PRIVATE_SENTINEL_TEST_CODE_WEBHOOK",
        spot_bug_line=None,
        spot_options_json=None,
        spot_correct_option_id=None,
        hints_json=(
            "Two separate SQL writes without a transaction can leave the wallet credited even if the ledger insert fails (or vice versa). How do you enforce both atomicity and deduplication?",
            "Create a UNIQUE index on wallet_ledger(event_id), wrap the entire operation in BEGIN IMMEDIATE ... COMMIT (with ROLLBACK in catch), and insert the ledger row BEFORE updating wallets.balance_paise.",
            "Inside BEGIN IMMEDIATE, run INSERT INTO wallet_ledger (event_id, user_id, amount_paise) VALUES (?, ?, ?) ON CONFLICT(event_id) DO NOTHING. If changes === 0, verify the existing ledger row matches (409 on mismatch) and return duplicate: true after COMMIT. Otherwise UPDATE wallets SET balance_paise = balance_paise + ? WHERE user_id = ?; throw status = 404 if changes === 0.",
        ),
        variant_of_task_id=task_1_id,
        is_active=True,
        created_at=_SEED_CREATED_AT,
    )

    task_3 = TaskInternal(
        id=task_3_id,
        slug="spot-sql-join-inflation",
        title="Spot the Inflated Order Total Query",
        stack="node-sql",
        mode="spot-the-bug",
        concept_tag="sql-aggregation",
        difficulty="medium",
        scenario_md=(
            "### Mobile Bug Drill\n"
            "A customer with **1 order** worth `50000` paise (`₹500.00`) containing **3 line items** "
            "sees `gross_total_paise: 150000` (`₹1,500.00`) on their account summary screen.\n\n"
            "Tap the **exact line** introducing the row multiplication bug and select the true root cause."
        ),
        starter_code=(
            "async function getCustomerTotals(db, customerId) {\n"
            "  const sql = `\n"
            "    SELECT\n"
            "      o.customer_id,\n"
            "      SUM(o.total_paise) AS gross_total_paise,\n"
            "      COUNT(oi.id) AS item_count\n"
            "    FROM orders o\n"
            "    INNER JOIN order_items oi ON oi.order_id = o.id\n"
            "    WHERE o.customer_id = ?\n"
            "    GROUP BY o.customer_id\n"
            "  `;\n"
            "  const row = db.prepare(sql).get(customerId);\n"
            "  return row ?? { customer_id: customerId, gross_total_paise: 0, item_count: 0 };\n"
            "}"
        ),
        test_code="assert.equal(fixed.gross_total_paise, 70000); // PRIVATE_SENTINEL_TEST_CODE_SPOT",
        spot_bug_line=8,
        spot_options_json=(
            SpotOption(
                id="opt_join_fanout",
                label=(
                    "The 1:N JOIN on order_items duplicates each order row once per item before "
                    "SUM(o.total_paise) runs, inflating totals by item count (and INNER JOIN drops 0-item orders)."
                ),
            ),
            SpotOption(
                id="opt_nullish_coalesce",
                label=(
                    "Using nullish coalescing (??) instead of logical OR (||) causes SQLite SUM() "
                    "to double-count numeric values returned as strings."
                ),
            ),
            SpotOption(
                id="opt_missing_group_by_id",
                label=(
                    "Filtering with WHERE o.customer_id = ? without an index on customer_id causes "
                    "SQLite to emit duplicate rows during a sequential table scan."
                ),
            ),
        ),
        spot_correct_option_id="opt_join_fanout",
        hints_json=(
            "Trace the intermediate result set produced by the FROM/JOIN clause BEFORE GROUP BY and SUM() execute.",
            "One order with 3 rows in order_items produces 3 joined rows — each carrying the full o.total_paise value.",
            "Line 8 (INNER JOIN order_items oi ON oi.order_id = o.id) introduces a 1:N fan-out; fix it by pre-aggregating order_items with GROUP BY order_id in a subquery and joining with LEFT JOIN.",
        ),
        variant_of_task_id=None,
        is_active=True,
        created_at=_SEED_CREATED_AT,
    )

    return (task_1, task_2, task_3)
