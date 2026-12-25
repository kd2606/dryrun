from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from app.schemas.common import Difficulty, Stack, TaskMode
from app.schemas.tasks import SpotOption, TaskPublic

_SEED_CREATED_AT = datetime(2026, 12, 24, 0, 0, 0, tzinfo=timezone.utc)

TASK_1_STARTER_CODE = """/**
 * Schema initialized before tests:
 *   CREATE TABLE IF NOT EXISTS registrations (
 *     id INTEGER PRIMARY KEY AUTOINCREMENT,
 *     request_id TEXT NOT NULL,
 *     email TEXT NOT NULL,
 *     full_name TEXT NOT NULL,
 *     created_at TEXT NOT NULL DEFAULT (datetime('now'))
 *   );
 */

function registerStudent(db, payload) {
  const { request_id: requestId, email, full_name: fullName } = payload ?? {};
  if (!requestId || !email || !fullName) {
    const err = new Error('request_id, email, and full_name are required');
    err.status = 400;
    throw err;
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedName = String(fullName).trim();

  // BUG: blind INSERT creates duplicate rows when a client retries the same request_id.
  const info = db
    .prepare(
      'INSERT INTO registrations (request_id, email, full_name) VALUES (?, ?, ?)'
    )
    .run(requestId, normalizedEmail, normalizedName);

  const student = db
    .prepare('SELECT id, request_id, email, full_name, created_at FROM registrations WHERE id = ?')
    .get(info.lastInsertRowid);

  return { status: 201, duplicate: false, student };
}

module.exports = { registerStudent };"""

TASK_1_TEST_CODE = """// PRIVATE_SENTINEL_TEST_CODE_REG
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { registerStudent } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return db;
}

test('first request inserts one row and returns 201', () => {
  const db = createDb();
  try {
    const first = registerStudent(db, {
      request_id: 'req-1001',
      email: 'Asha.Rao@College.edu',
      full_name: 'Asha Rao',
    });
    assert.equal(first.status, 201);
    assert.equal(first.duplicate, false);
    assert.equal(first.student.email, 'asha.rao@college.edu');
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM registrations').get();
    assert.equal(count, 1);
  } finally {
    db.close();
  }
});

test('retrying identical request_id returns 200 duplicate without inserting another row', () => {
  const db = createDb();
  try {
    const first = registerStudent(db, {
      request_id: 'req-1001',
      email: 'Asha.Rao@College.edu',
      full_name: 'Asha Rao',
    });
    const retry = registerStudent(db, {
      request_id: 'req-1001',
      email: 'asha.rao@college.edu',
      full_name: 'Asha Rao',
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.student.id, first.student.id);
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM registrations').get();
    assert.equal(count, 1);
  } finally {
    db.close();
  }
});

test('reusing request_id with conflicting payload throws status 409', () => {
  const db = createDb();
  try {
    registerStudent(db, {
      request_id: 'req-1001',
      email: 'asha.rao@college.edu',
      full_name: 'Asha Rao',
    });
    assert.throws(
      () =>
        registerStudent(db, {
          request_id: 'req-1001',
          email: 'other@college.edu',
          full_name: 'Other Student',
        }),
      (err) => err && err.status === 409
    );
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM registrations').get();
    assert.equal(count, 1);
  } finally {
    db.close();
  }
});

test('enforces uniqueness at the SQLite database layer', () => {
  const db = createDb();
  try {
    registerStudent(db, {
      request_id: 'req-db-unique',
      email: 'db@college.edu',
      full_name: 'DB Student',
    });
    assert.throws(
      () =>
        db
          .prepare('INSERT INTO registrations (request_id, email, full_name) VALUES (?, ?, ?)')
          .run('req-db-unique', 'second@college.edu', 'Second Student'),
      /UNIQUE constraint failed/i
    );
  } finally {
    db.close();
  }
});

test('distinct request_ids create separate rows and missing fields throw 400', () => {
  const db = createDb();
  try {
    const a = registerStudent(db, {
      request_id: 'req-a',
      email: 'a@college.edu',
      full_name: 'Student A',
    });
    const b = registerStudent(db, {
      request_id: 'req-b',
      email: 'b@college.edu',
      full_name: 'Student B',
    });
    assert.notEqual(a.student.id, b.student.id);
    assert.throws(
      () => registerStudent(db, { request_id: 'req-missing' }),
      (err) => err && err.status === 400
    );
  } finally {
    db.close();
  }
});"""

TASK_2_STARTER_CODE = """/**
 * Schema initialized before tests:
 *   CREATE TABLE IF NOT EXISTS wallets (
 *     user_id TEXT PRIMARY KEY,
 *     balance_paise INTEGER NOT NULL CHECK (balance_paise >= 0)
 *   );
 *   CREATE TABLE IF NOT EXISTS wallet_ledger (
 *     id INTEGER PRIMARY KEY AUTOINCREMENT,
 *     event_id TEXT NOT NULL,
 *     user_id TEXT NOT NULL REFERENCES wallets(user_id),
 *     amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
 *     created_at TEXT NOT NULL DEFAULT (datetime('now'))
 *   );
 */

function handlePaymentWebhook(db, event) {
  const { event_id: eventId, user_id: userId, amount_paise: amountPaise } = event ?? {};
  if (!eventId || !userId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    const err = new Error('event_id, user_id, and positive integer amount_paise are required');
    err.status = 400;
    throw err;
  }

  // BUG: non-atomic update with no event_id uniqueness guard double-credits wallets on retry.
  db.prepare('UPDATE wallets SET balance_paise = balance_paise + ? WHERE user_id = ?').run(
    amountPaise,
    userId
  );
  db.prepare(
    'INSERT INTO wallet_ledger (event_id, user_id, amount_paise) VALUES (?, ?, ?)'
  ).run(eventId, userId, amountPaise);

  const wallet = db
    .prepare('SELECT balance_paise FROM wallets WHERE user_id = ?')
    .get(userId);

  return { status: 200, duplicate: false, balance_paise: wallet ? wallet.balance_paise : 0 };
}

module.exports = { handlePaymentWebhook };"""

TASK_2_TEST_CODE = """// PRIVATE_SENTINEL_TEST_CODE_WEBHOOK
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { handlePaymentWebhook } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE wallets (
      user_id TEXT PRIMARY KEY,
      balance_paise INTEGER NOT NULL CHECK (balance_paise >= 0)
    );
    CREATE TABLE wallet_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES wallets(user_id),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO wallets (user_id, balance_paise) VALUES ('user-1', 10000);
  `);
  return db;
}

test('first webhook credits wallet once and replay is a no-op', () => {
  const db = createDb();
  try {
    const first = handlePaymentWebhook(db, {
      event_id: 'evt-9001',
      user_id: 'user-1',
      amount_paise: 5000,
    });
    assert.equal(first.status, 200);
    assert.equal(first.duplicate, false);
    assert.equal(first.balance_paise, 15000);

    const replay = handlePaymentWebhook(db, {
      event_id: 'evt-9001',
      user_id: 'user-1',
      amount_paise: 5000,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.balance_paise, 15000);

    const { ledgerCount } = db
      .prepare('SELECT COUNT(*) AS ledgerCount FROM wallet_ledger WHERE event_id = ?')
      .get('evt-9001');
    assert.equal(ledgerCount, 1);
  } finally {
    db.close();
  }
});

test('replaying event_id with mismatched payload throws 409 and preserves balance', () => {
  const db = createDb();
  try {
    handlePaymentWebhook(db, {
      event_id: 'evt-9001',
      user_id: 'user-1',
      amount_paise: 5000,
    });
    assert.throws(
      () =>
        handlePaymentWebhook(db, {
          event_id: 'evt-9001',
          user_id: 'user-1',
          amount_paise: 99999,
        }),
      (err) => err && err.status === 409
    );
    const wallet = db.prepare('SELECT balance_paise FROM wallets WHERE user_id = ?').get('user-1');
    assert.equal(wallet.balance_paise, 15000);
  } finally {
    db.close();
  }
});

test('enforces event_id uniqueness at the SQLite database layer', () => {
  const db = createDb();
  try {
    handlePaymentWebhook(db, {
      event_id: 'evt-unique',
      user_id: 'user-1',
      amount_paise: 1000,
    });
    assert.throws(
      () =>
        db
          .prepare('INSERT INTO wallet_ledger (event_id, user_id, amount_paise) VALUES (?, ?, ?)')
          .run('evt-unique', 'user-1', 1000),
      /UNIQUE constraint failed/i
    );
  } finally {
    db.close();
  }
});

test('missing wallet throws 404 and leaves zero orphaned ledger entries', () => {
  const db = createDb();
  try {
    assert.throws(
      () =>
        handlePaymentWebhook(db, {
          event_id: 'evt-missing-wallet',
          user_id: 'ghost-user',
          amount_paise: 2500,
        }),
      (err) => err && err.status === 404
    );
    const { ledgerCount } = db.prepare('SELECT COUNT(*) AS ledgerCount FROM wallet_ledger').get();
    assert.equal(ledgerCount, 0);
  } finally {
    db.close();
  }
});

test('invalid amount_paise values throw 400', () => {
  const db = createDb();
  try {
    for (const badAmount of [0, -100, 12.5, '500']) {
      assert.throws(
        () =>
          handlePaymentWebhook(db, {
            event_id: 'evt-bad-' + String(badAmount),
            user_id: 'user-1',
            amount_paise: badAmount,
          }),
        (err) => err && err.status === 400
      );
    }
  } finally {
    db.close();
  }
});"""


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
        starter_code=TASK_1_STARTER_CODE,
        test_code=TASK_1_TEST_CODE,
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
        starter_code=TASK_2_STARTER_CODE,
        test_code=TASK_2_TEST_CODE,
        spot_bug_line=None,
        spot_options_json=None,
        spot_correct_option_id=None,
        hints_json=(
            "Two separate SQL writes without a transaction can leave the wallet credited even if the ledger insert fails (or vice versa). How do you enforce both atomicity and deduplication?",
            "Create a UNIQUE index on wallet_ledger(event_id), wrap the entire operation in BEGIN IMMEDIATE ... COMMIT (with ROLLBACK in catch), and insert the ledger row BEFORE updating wallets.balance_paise.",
            "First run CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_ledger_event_id ON wallet_ledger(event_id). Inside BEGIN IMMEDIATE, check wallet_ledger for event_id first (throw 409 on mismatched user_id or amount_paise, or COMMIT and return duplicate: true with current wallet balance). Otherwise verify the wallet exists (throw 404 if missing, triggering ROLLBACK), insert into wallet_ledger, update wallets.balance_paise, and COMMIT.",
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

    task_4 = TaskInternal(
        id=UUID("11111111-1111-4111-8111-111111111104"),
        slug="spot-async-missing-await",
        title="Spot the Bypassed Withdrawal Balance Check",
        stack="node-sql",
        mode="spot-the-bug",
        concept_tag="async-correctness",
        difficulty="easy",
        scenario_md=(
            "### Mobile Bug Drill\n"
            "`checkSufficientBalance` is an `async` function returning `Promise<boolean>`. "
            "In production, users with a `0` paise balance are receiving `status: 200` and "
            "negative wallet balances on withdrawal requests.\n\n"
            "Tap the **exact line** introducing the bug and select the true root cause."
        ),
        starter_code=(
            "async function approveWithdrawal(db, userId, amountPaise) {\n"
            "  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {\n"
            "    return { ok: false, status: 400 };\n"
            "  }\n"
            "  const hasFunds = checkSufficientBalance(db, userId, amountPaise);\n"
            "  if (!hasFunds) {\n"
            "    return { ok: false, status: 402 };\n"
            "  }\n"
            "  await db.run(\n"
            "    'UPDATE wallets SET balance_paise = balance_paise - ? WHERE user_id = ?',\n"
            "    [amountPaise, userId]\n"
            "  );\n"
            "  return { ok: true, status: 200 };\n"
            "}"
        ),
        test_code="assert.equal(res.status, 402); // PRIVATE_SENTINEL_TEST_CODE_ASYNC",
        spot_bug_line=5,
        spot_options_json=(
            SpotOption(
                id="opt_missing_await",
                label=(
                    "checkSufficientBalance returns a Promise; omitting await makes hasFunds "
                    "a truthy Promise object, bypassing the !hasFunds guard on every withdrawal."
                ),
            ),
            SpotOption(
                id="opt_safe_integer",
                label=(
                    "Number.isSafeInteger rejects valid integer amounts returned by SQLite "
                    "as strings, silently skipping the balance check."
                ),
            ),
            SpotOption(
                id="opt_update_order",
                label=(
                    "Calling await db.run(...) after the conditional causes JavaScript to hoist "
                    "the UPDATE statement above the if (!hasFunds) guard."
                ),
            ),
        ),
        spot_correct_option_id="opt_missing_await",
        hints_json=(
            "Look at the return type of an async helper when called inside approveWithdrawal.",
            "In JavaScript, is a pending Promise object truthy or falsy when evaluated in if (!hasFunds)?",
            "Line 5 omits await before checkSufficientBalance(...), so !hasFunds is always false regardless of the resolved boolean.",
        ),
        variant_of_task_id=None,
        is_active=True,
        created_at=_SEED_CREATED_AT,
    )

    task_5 = TaskInternal(
        id=UUID("11111111-1111-4111-8111-111111111105"),
        slug="spot-sql-unscoped-update",
        title="Spot the Cross-Tenant Order Cancellation Bug",
        stack="node-sql",
        mode="spot-the-bug",
        concept_tag="authorization",
        difficulty="medium",
        scenario_md=(
            "### Mobile Bug Drill\n"
            "Security testing shows any authenticated user can send another customer's "
            "`orderId` to `cancelOrder` and receive `{ ok: true, status: 200 }`, cancelling "
            "an order they do not own.\n\n"
            "Tap the **exact line** introducing the authorization flaw and select the true root cause."
        ),
        starter_code=(
            "function cancelOrder(db, currentUserId, orderId) {\n"
            "  if (!currentUserId || !orderId) {\n"
            "    return { ok: false, status: 400 };\n"
            "  }\n"
            "  const result = db\n"
            "    .prepare(\n"
            "      'UPDATE orders SET status = ? WHERE id = ?'\n"
            "    )\n"
            "    .run('cancelled', orderId);\n"
            "  if (result.changes === 0) {\n"
            "    return { ok: false, status: 404 };\n"
            "  }\n"
            "  return { ok: true, status: 200 };\n"
            "}"
        ),
        test_code="assert.equal(res.status, 404); // PRIVATE_SENTINEL_TEST_CODE_IDOR",
        spot_bug_line=7,
        spot_options_json=(
            SpotOption(
                id="opt_missing_tenant_scope",
                label=(
                    "The UPDATE WHERE clause filters only by id = ? and omits AND user_id = ?, "
                    "letting any authenticated user cancel another user's order (IDOR)."
                ),
            ),
            SpotOption(
                id="opt_sql_injection",
                label=(
                    "Passing 'cancelled' and orderId to .run() concatenates raw SQL strings "
                    "and permits arbitrary SQL injection."
                ),
            ),
            SpotOption(
                id="opt_changes_check",
                label=(
                    "Checking result.changes === 0 instead of result.lastInsertRowid === 0 "
                    "causes SQLite UPDATE queries to always report success."
                ),
            ),
        ),
        spot_correct_option_id="opt_missing_tenant_scope",
        hints_json=(
            "Notice which parameter is validated at the top of cancelOrder but never bound into the SQL query.",
            "If User A submits User B's orderId, which row does WHERE id = ? modify?",
            "Line 7 lacks tenant scoping: change WHERE id = ? to WHERE id = ? AND user_id = ? and pass currentUserId to .run('cancelled', orderId, currentUserId).",
        ),
        variant_of_task_id=None,
        is_active=True,
        created_at=_SEED_CREATED_AT,
    )

    return (task_1, task_2, task_3, task_4, task_5)
