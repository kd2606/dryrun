-- DryRun Seed Data (Sprint 4)
-- 11 placement-grade Node.js + SQLite debugging tasks:
--   6 workbench tasks (3 baseline + unseen variant pairs)
--   5 spot-the-bug mobile drills
-- Uses deterministic UUIDs and ON CONFLICT DO UPDATE so re-runs are idempotent.

-- ---------------------------------------------------------------------------
-- Task 1 (Baseline Workbench): Duplicate Student Registration on Retry
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111101',
    'retry-duplicate-registration',
    'Fix Duplicate Student Registrations on Network Retry',
    'node-sql',
    'workbench',
    'idempotency',
    'medium',
    $md$### Incident Report
Campus placement students submit `POST /students/register` from flaky mobile connections. When the client times out before receiving the `201` response, its HTTP library retries the request with the **exact same `request_id`**.

Our SQLite handler currently inserts a brand-new row on every retry, leaving duplicate student registrations in the table and corrupting downstream interview slot counts.

### Requirements
1. Ensure repeated requests with the same `request_id` and identical `(email, full_name)` create **exactly one** row and return `{ status: 200, duplicate: true, student }`.
2. Return `{ status: 201, duplicate: false, student }` on the first successful registration.
3. If the same `request_id` is reused with a different `email` or `full_name`, throw an error with `err.status = 409` (`IDEMPOTENCY_PAYLOAD_MISMATCH`) without modifying the existing record.
4. Enforce idempotency at the **database layer** (not just in-memory JS state) so concurrent or restarted processes remain safe.
5. Reject missing `request_id`, `email`, or `full_name` with `err.status = 400`.$md$,
    $code$/**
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

module.exports = { registerStudent };
$code$,
    $test$const test = require('node:test');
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
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "A SELECT-then-INSERT in JavaScript still races across concurrent requests. Which database constraint guarantees a single row per request_id even after a process restart?",
        "Add a UNIQUE index on registrations(request_id) and use an atomic INSERT ... ON CONFLICT(request_id) DO NOTHING statement instead of a blind INSERT.",
        "After running INSERT INTO registrations (request_id, email, full_name) VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING, check info.changes. If info.changes === 0, query the existing row by request_id; throw an Error with status = 409 if email or full_name differs, otherwise return { status: 200, duplicate: true, student }."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 2 (Transfer Variant Workbench): Double-Credited Payment Webhook
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111102',
    'retry-duplicate-payment-webhook',
    'Prevent Double-Credit on Replayed Payment Webhook',
    'node-sql',
    'workbench',
    'idempotency',
    'hard',
    $md$### Incident Report
Our payment provider guarantees **at-least-once delivery** for `payment.captured` webhooks. When our endpoint responds slowly, the gateway replays the same `event_id`.

Currently, `handlePaymentWebhook` appends to `wallet_ledger` and increments `wallets.balance_paise` outside a transaction and without deduplicating `event_id`. Every retry double-credits the customer's wallet.

### Requirements
1. Validate `event_id`, `user_id`, and ensure `amount_paise` is a positive safe integer (throw `err.status = 400` otherwise).
2. Perform ledger insertion and wallet credit **atomically inside a single SQLite transaction** so a failure in either step rolls back both.
3. On duplicate `event_id` with identical `(user_id, amount_paise)`, do **not** credit the wallet again and return `{ status: 200, duplicate: true, balance_paise }`.
4. On duplicate `event_id` with mismatched `user_id` or `amount_paise`, roll back and throw `err.status = 409`.
5. If the target wallet does not exist, roll back (do not leave an orphaned ledger row) and throw `err.status = 404`.$md$,
    $code$/**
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

module.exports = { handlePaymentWebhook };
$code$,
    $test$const test = require('node:test');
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
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "Two separate SQL writes without a transaction can leave the wallet credited even if the ledger insert fails (or vice versa). How do you enforce both atomicity and deduplication?",
        "Create a UNIQUE index on wallet_ledger(event_id), wrap the entire operation in BEGIN IMMEDIATE ... COMMIT (with ROLLBACK in catch), and insert the ledger row BEFORE updating wallets.balance_paise.",
        "First run CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_ledger_event_id ON wallet_ledger(event_id). Inside BEGIN IMMEDIATE, check wallet_ledger for event_id first (throw 409 on mismatched user_id or amount_paise, or COMMIT and return duplicate: true with current wallet balance). Otherwise verify the wallet exists (throw 404 if missing, triggering ROLLBACK), insert into wallet_ledger, update wallets.balance_paise, and COMMIT."
    ]$json$::jsonb,
    '11111111-1111-4111-8111-111111111101',
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 3 (Spot-the-Bug Mobile Drill): SQL JOIN Fan-Out Inflating Order Totals
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111103',
    'spot-sql-join-inflation',
    'Spot the Inflated Order Total Query',
    'node-sql',
    'spot-the-bug',
    'sql-aggregation',
    'medium',
    $md$### Mobile Bug Drill
A customer with **1 order** worth `50000` paise (`₹500.00`) containing **3 line items** sees `gross_total_paise: 150000` (`₹1,500.00`) on their account summary screen.

Tap the **exact line** introducing the row multiplication bug and select the true root cause.$md$,
    $code$async function getCustomerTotals(db, customerId) {
  const sql = `
    SELECT
      o.customer_id,
      SUM(o.total_paise) AS gross_total_paise,
      COUNT(oi.id) AS item_count
    FROM orders o
    INNER JOIN order_items oi ON oi.order_id = o.id
    WHERE o.customer_id = ?
    GROUP BY o.customer_id
  `;
  const row = db.prepare(sql).get(customerId);
  return row ?? { customer_id: customerId, gross_total_paise: 0, item_count: 0 };
}$code$,
    $test$const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id TEXT NOT NULL, total_paise INTEGER NOT NULL);
  CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id));
  INSERT INTO orders (id, customer_id, total_paise) VALUES (1, 'cust-1', 50000);
  INSERT INTO orders (id, customer_id, total_paise) VALUES (2, 'cust-1', 20000);
  INSERT INTO order_items (id, order_id) VALUES (10, 1), (11, 1), (12, 1);
`);

// Buggy query produces 150000 (50000 * 3) and drops order #2 completely.
const buggy = db.prepare(`
  SELECT o.customer_id, SUM(o.total_paise) AS gross_total_paise, COUNT(oi.id) AS item_count
  FROM orders o
  INNER JOIN order_items oi ON oi.order_id = o.id
  WHERE o.customer_id = ?
  GROUP BY o.customer_id
`).get('cust-1');
assert.equal(buggy.gross_total_paise, 150000);

// Fixed query pre-aggregates order_items per order_id and uses LEFT JOIN.
const fixed = db.prepare(`
  SELECT o.customer_id, SUM(o.total_paise) AS gross_total_paise, COALESCE(SUM(oi.item_count), 0) AS item_count
  FROM orders o
  LEFT JOIN (
    SELECT order_id, COUNT(*) AS item_count
    FROM order_items
    GROUP BY order_id
  ) oi ON oi.order_id = o.id
  WHERE o.customer_id = ?
  GROUP BY o.customer_id
`).get('cust-1');
assert.equal(fixed.gross_total_paise, 70000);
assert.equal(fixed.item_count, 3);
db.close();
$test$,
    8,
    $json$[
        {
            "id": "opt_join_fanout",
            "label": "The 1:N JOIN on order_items duplicates each order row once per item before SUM(o.total_paise) runs, inflating totals by item count (and INNER JOIN drops 0-item orders)."
        },
        {
            "id": "opt_nullish_coalesce",
            "label": "Using nullish coalescing (??) instead of logical OR (||) causes SQLite SUM() to double-count numeric values returned as strings."
        },
        {
            "id": "opt_missing_group_by_id",
            "label": "Filtering with WHERE o.customer_id = ? without an index on customer_id causes SQLite to emit duplicate rows during a sequential table scan."
        }
    ]$json$::jsonb,
    'opt_join_fanout',
    $json$[
        "Trace the intermediate result set produced by the FROM/JOIN clause BEFORE GROUP BY and SUM() execute.",
        "One order with 3 rows in order_items produces 3 joined rows — each carrying the full o.total_paise value.",
        "Line 8 (INNER JOIN order_items oi ON oi.order_id = o.id) introduces a 1:N fan-out; fix it by pre-aggregating order_items with GROUP BY order_id in a subquery and joining with LEFT JOIN."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 4 (Spot-the-Bug Mobile Drill): Missing await on async balance check
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111104',
    'spot-async-missing-await',
    'Spot the Bypassed Withdrawal Balance Check',
    'node-sql',
    'spot-the-bug',
    'async-correctness',
    'easy',
    $md$### Mobile Bug Drill
`checkSufficientBalance` is an `async` function returning `Promise<boolean>`. In production, users with a `0` paise balance are receiving `status: 200` and negative wallet balances on withdrawal requests.

Tap the **exact line** introducing the bug and select the true root cause.$md$,
    $code$async function approveWithdrawal(db, userId, amountPaise) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return { ok: false, status: 400 };
  }
  const hasFunds = checkSufficientBalance(db, userId, amountPaise);
  if (!hasFunds) {
    return { ok: false, status: 402 };
  }
  await db.run(
    'UPDATE wallets SET balance_paise = balance_paise - ? WHERE user_id = ?',
    [amountPaise, userId]
  );
  return { ok: true, status: 200 };
}$code$,
    $test$const assert = require('node:assert/strict');
async function checkSufficientBalance() { return false; }
assert.equal(Boolean(checkSufficientBalance()), true);
assert.equal(await checkSufficientBalance(), false);
$test$,
    5,
    $json$[
        {
            "id": "opt_missing_await",
            "label": "checkSufficientBalance returns a Promise; omitting await makes hasFunds a truthy Promise object, bypassing the !hasFunds guard on every withdrawal."
        },
        {
            "id": "opt_safe_integer",
            "label": "Number.isSafeInteger rejects valid integer amounts returned by SQLite as strings, silently skipping the balance check."
        },
        {
            "id": "opt_update_order",
            "label": "Calling await db.run(...) after the conditional causes JavaScript to hoist the UPDATE statement above the if (!hasFunds) guard."
        }
    ]$json$::jsonb,
    'opt_missing_await',
    $json$[
        "Look at the return type of an async helper when called inside approveWithdrawal.",
        "In JavaScript, is a pending Promise object truthy or falsy when evaluated in if (!hasFunds)?",
        "Line 5 omits await before checkSufficientBalance(...), so !hasFunds is always false regardless of the resolved boolean."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 5 (Spot-the-Bug Mobile Drill): Unscoped UPDATE (IDOR)
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111105',
    'spot-sql-unscoped-update',
    'Spot the Cross-Tenant Order Cancellation Bug',
    'node-sql',
    'spot-the-bug',
    'authorization',
    'medium',
    $md$### Mobile Bug Drill
Security testing shows any authenticated user can send another customer's `orderId` to `cancelOrder` and receive `{ ok: true, status: 200 }`, cancelling an order they do not own.

Tap the **exact line** introducing the authorization flaw and select the true root cause.$md$,
    $code$function cancelOrder(db, currentUserId, orderId) {
  if (!currentUserId || !orderId) {
    return { ok: false, status: 400 };
  }
  const result = db
    .prepare(
      'UPDATE orders SET status = ? WHERE id = ?'
    )
    .run('cancelled', orderId);
  if (result.changes === 0) {
    return { ok: false, status: 404 };
  }
  return { ok: true, status: 200 };
}$code$,
    $test$const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, status TEXT NOT NULL); INSERT INTO orders VALUES (42, 'victim', 'active');");
const scoped = db.prepare('UPDATE orders SET status = ? WHERE id = ? AND user_id = ?').run('cancelled', 42, 'attacker');
assert.equal(scoped.changes, 0);
db.close();
$test$,
    7,
    $json$[
        {
            "id": "opt_missing_tenant_scope",
            "label": "The UPDATE WHERE clause filters only by id = ? and omits AND user_id = ?, letting any authenticated user cancel another user's order (IDOR)."
        },
        {
            "id": "opt_sql_injection",
            "label": "Passing 'cancelled' and orderId to .run() concatenates raw SQL strings and permits arbitrary SQL injection."
        },
        {
            "id": "opt_changes_check",
            "label": "Checking result.changes === 0 instead of result.lastInsertRowid === 0 causes SQLite UPDATE queries to always report success."
        }
    ]$json$::jsonb,
    'opt_missing_tenant_scope',
    $json$[
        "Notice which parameter is validated at the top of cancelOrder but never bound into the SQL query.",
        "If User A submits User B's orderId, which row does WHERE id = ? modify?",
        "Line 7 lacks tenant scoping: change WHERE id = ? to WHERE id = ? AND user_id = ? and pass currentUserId to .run('cancelled', orderId, currentUserId)."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 6 (Pair 2 Baseline Workbench): SQL Join Fan-Out Revenue Report
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111106',
    'sql-join-revenue-inflation',
    'Fix Order Revenue Report Inflation from SQL Join Fan-Out',
    'node-sql',
    'workbench',
    'sql-aggregation',
    'medium',
    $md$### Incident Report
Finance dashboards show wildly inflated customer revenue whenever an order has multiple `order_items` and multiple partial `payments`. Worse, unpaid orders vanish entirely from the report.

### Requirements
1. Pre-aggregate `order_items` and `payments` per `order_id` using CTEs or subqueries so every order contributes **exactly once** to `order_count` and `gross_order_paise`.
2. Use `LEFT JOIN` and `COALESCE(..., 0)` so unpaid orders and zero-item orders are preserved.
3. Return `{ customer_id, order_count, item_units, gross_order_paise, paid_paise, balance_due_paise }` where `balance_due_paise = gross_order_paise - paid_paise`.
4. Return zeroed totals when the customer has no orders.
5. Reject blank or missing `customerId` with `err.status = 400`.$md$,
    $code$/**
 * Schema initialized before tests:
 *   CREATE TABLE orders (
 *     id INTEGER PRIMARY KEY,
 *     customer_id TEXT NOT NULL,
 *     order_total_paise INTEGER NOT NULL
 *   );
 *   CREATE TABLE order_items (
 *     id INTEGER PRIMARY KEY,
 *     order_id INTEGER NOT NULL REFERENCES orders(id),
 *     quantity INTEGER NOT NULL
 *   );
 *   CREATE TABLE payments (
 *     id INTEGER PRIMARY KEY,
 *     order_id INTEGER NOT NULL REFERENCES orders(id),
 *     amount_paise INTEGER NOT NULL
 *   );
 */

function getOrderRevenueReport(db, customerId) {
  if (typeof customerId !== 'string' || !customerId.trim()) {
    const err = new Error('customerId is required');
    err.status = 400;
    throw err;
  }

  // BUG: joining orders directly to both 1:N tables multiplies rows (items x payments)
  // and INNER JOIN drops unpaid or zero-item orders.
  const row = db
    .prepare(`
      SELECT
        o.customer_id AS customer_id,
        COUNT(DISTINCT o.id) AS order_count,
        SUM(oi.quantity) AS item_units,
        SUM(o.order_total_paise) AS gross_order_paise,
        SUM(p.amount_paise) AS paid_paise
      FROM orders o
      INNER JOIN order_items oi ON oi.order_id = o.id
      INNER JOIN payments p ON p.order_id = o.id
      WHERE o.customer_id = ?
      GROUP BY o.customer_id
    `)
    .get(customerId);

  if (!row) {
    return {
      customer_id: customerId,
      order_count: 0,
      item_units: 0,
      gross_order_paise: 0,
      paid_paise: 0,
      balance_due_paise: 0,
    };
  }

  return {
    customer_id: row.customer_id,
    order_count: row.order_count,
    item_units: row.item_units,
    gross_order_paise: row.gross_order_paise,
    paid_paise: row.paid_paise,
    balance_due_paise: row.gross_order_paise - row.paid_paise,
  };
}

module.exports = { getOrderRevenueReport };
$code$,
    $test$const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { getOrderRevenueReport } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      customer_id TEXT NOT NULL,
      order_total_paise INTEGER NOT NULL
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      quantity INTEGER NOT NULL
    );
    CREATE TABLE payments (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      amount_paise INTEGER NOT NULL
    );
  `);
  return db;
}

test('multi-item multi-payment order avoids Cartesian fan-out', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO orders VALUES (1, 'cust-1', 10000);
      INSERT INTO order_items VALUES (10, 1, 2), (11, 1, 1), (12, 1, 1);
      INSERT INTO payments VALUES (100, 1, 6000), (101, 1, 4000);
    `);
    const report = getOrderRevenueReport(db, 'cust-1');
    assert.deepEqual(report, {
      customer_id: 'cust-1',
      order_count: 1,
      item_units: 4,
      gross_order_paise: 10000,
      paid_paise: 10000,
      balance_due_paise: 0,
    });
  } finally {
    db.close();
  }
});

test('unpaid orders are included with paid_paise = 0', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO orders VALUES (1, 'cust-2', 7500);
      INSERT INTO order_items VALUES (10, 1, 3);
    `);
    const report = getOrderRevenueReport(db, 'cust-2');
    assert.deepEqual(report, {
      customer_id: 'cust-2',
      order_count: 1,
      item_units: 3,
      gross_order_paise: 7500,
      paid_paise: 0,
      balance_due_paise: 7500,
    });
  } finally {
    db.close();
  }
});

test('orders with zero items and partial payment are retained', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO orders VALUES (1, 'cust-3', 5000);
      INSERT INTO payments VALUES (100, 1, 1500);
    `);
    const report = getOrderRevenueReport(db, 'cust-3');
    assert.deepEqual(report, {
      customer_id: 'cust-3',
      order_count: 1,
      item_units: 0,
      gross_order_paise: 5000,
      paid_paise: 1500,
      balance_due_paise: 3500,
    });
  } finally {
    db.close();
  }
});

test('aggregates mixed orders across a customer accurately and ignores other customers', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO orders VALUES (1, 'cust-mix', 10000), (2, 'cust-mix', 4000), (3, 'cust-mix', 2500), (4, 'other', 99000);
      INSERT INTO order_items VALUES (10, 1, 2), (11, 1, 1), (12, 2, 5), (13, 4, 9);
      INSERT INTO payments VALUES (100, 1, 3000), (101, 1, 4000), (102, 3, 2500), (103, 4, 99000);
    `);
    const report = getOrderRevenueReport(db, 'cust-mix');
    assert.deepEqual(report, {
      customer_id: 'cust-mix',
      order_count: 3,
      item_units: 8,
      gross_order_paise: 16500,
      paid_paise: 9500,
      balance_due_paise: 7000,
    });
  } finally {
    db.close();
  }
});

test('customer with no orders returns zeroes and blank customerId throws 400', () => {
  const db = createDb();
  try {
    assert.deepEqual(getOrderRevenueReport(db, 'cust-none'), {
      customer_id: 'cust-none',
      order_count: 0,
      item_units: 0,
      gross_order_paise: 0,
      paid_paise: 0,
      balance_due_paise: 0,
    });
    assert.throws(
      () => getOrderRevenueReport(db, '   '),
      (err) => err && err.status === 400
    );
  } finally {
    db.close();
  }
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "Joining orders directly to two separate 1:N tables creates a Cartesian product of (items x payments) rows per order before SUM() runs.",
        "Aggregate order_items (SUM(quantity) GROUP BY order_id) and payments (SUM(amount_paise) GROUP BY order_id) independently first, then LEFT JOIN both to orders.",
        "Use two CTEs (item_totals and payment_totals), LEFT JOIN both onto orders o ON order_id = o.id, wrap aggregates in COALESCE(SUM(...), 0), and compute balance_due_paise = gross_order_paise - paid_paise."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 7 (Pair 2 Variant Workbench): Instructor Payout Overcounting
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111107',
    'sql-join-payout-overcount',
    'Fix Instructor Payout Overcounting Across Enrollments and Refunds',
    'node-sql',
    'workbench',
    'sql-aggregation',
    'hard',
    $md$### Incident Report
Our monthly creator settlement job joins `courses`, `enrollments`, and `refunds` directly. Any course with both multiple enrollments and multiple refunds overcounts `gross_fee_paise`, `refund_paise`, and `enrollment_count`, while courses with zero refunds are excluded completely.

### Requirements
1. Pre-aggregate `enrollments` and `refunds` independently by `course_id` so neither table multiplies the other.
2. Preserve courses with zero refunds or zero enrollments using `LEFT JOIN` and `COALESCE(..., 0)`.
3. Return `{ instructor_id, course_count, enrollment_count, gross_fee_paise, refund_paise, net_payout_paise }` where `net_payout_paise = gross_fee_paise - refund_paise`.
4. Return zeroed totals when the instructor has no courses.
5. Reject blank or missing `instructorId` with `err.status = 400`.$md$,
    $code$/**
 * Schema initialized before tests:
 *   CREATE TABLE courses (
 *     id INTEGER PRIMARY KEY,
 *     instructor_id TEXT NOT NULL,
 *     list_price_paise INTEGER NOT NULL
 *   );
 *   CREATE TABLE enrollments (
 *     id INTEGER PRIMARY KEY,
 *     course_id INTEGER NOT NULL REFERENCES courses(id),
 *     fee_paise INTEGER NOT NULL
 *   );
 *   CREATE TABLE refunds (
 *     id INTEGER PRIMARY KEY,
 *     course_id INTEGER NOT NULL REFERENCES courses(id),
 *     amount_paise INTEGER NOT NULL
 *   );
 */

function getInstructorPayoutSummary(db, instructorId) {
  if (typeof instructorId !== 'string' || !instructorId.trim()) {
    const err = new Error('instructorId is required');
    err.status = 400;
    throw err;
  }

  // BUG: direct joins across enrollments and refunds cause Cartesian overcounting
  // and drop courses missing either enrollments or refunds.
  const row = db
    .prepare(`
      SELECT
        c.instructor_id AS instructor_id,
        COUNT(DISTINCT c.id) AS course_count,
        COUNT(e.id) AS enrollment_count,
        SUM(e.fee_paise) AS gross_fee_paise,
        SUM(r.amount_paise) AS refund_paise
      FROM courses c
      INNER JOIN enrollments e ON e.course_id = c.id
      INNER JOIN refunds r ON r.course_id = c.id
      WHERE c.instructor_id = ?
      GROUP BY c.instructor_id
    `)
    .get(instructorId);

  if (!row) {
    return {
      instructor_id: instructorId,
      course_count: 0,
      enrollment_count: 0,
      gross_fee_paise: 0,
      refund_paise: 0,
      net_payout_paise: 0,
    };
  }

  return {
    instructor_id: row.instructor_id,
    course_count: row.course_count,
    enrollment_count: row.enrollment_count,
    gross_fee_paise: row.gross_fee_paise,
    refund_paise: row.refund_paise,
    net_payout_paise: row.gross_fee_paise - row.refund_paise,
  };
}

module.exports = { getInstructorPayoutSummary };
$code$,
    $test$const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { getInstructorPayoutSummary } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE courses (
      id INTEGER PRIMARY KEY,
      instructor_id TEXT NOT NULL,
      list_price_paise INTEGER NOT NULL
    );
    CREATE TABLE enrollments (
      id INTEGER PRIMARY KEY,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      fee_paise INTEGER NOT NULL
    );
    CREATE TABLE refunds (
      id INTEGER PRIMARY KEY,
      course_id INTEGER NOT NULL REFERENCES courses(id),
      amount_paise INTEGER NOT NULL
    );
  `);
  return db;
}

test('course with multiple enrollments and refunds avoids fan-out inflation', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO courses VALUES (1, 'inst-1', 5000);
      INSERT INTO enrollments VALUES (10, 1, 5000), (11, 1, 4500), (12, 1, 5000);
      INSERT INTO refunds VALUES (100, 1, 1000), (101, 1, 500);
    `);
    assert.deepEqual(getInstructorPayoutSummary(db, 'inst-1'), {
      instructor_id: 'inst-1',
      course_count: 1,
      enrollment_count: 3,
      gross_fee_paise: 14500,
      refund_paise: 1500,
      net_payout_paise: 13000,
    });
  } finally {
    db.close();
  }
});

test('course with enrollments and zero refunds retains full payout', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO courses VALUES (1, 'inst-2', 3000);
      INSERT INTO enrollments VALUES (10, 1, 3000), (11, 1, 2500);
    `);
    assert.deepEqual(getInstructorPayoutSummary(db, 'inst-2'), {
      instructor_id: 'inst-2',
      course_count: 1,
      enrollment_count: 2,
      gross_fee_paise: 5500,
      refund_paise: 0,
      net_payout_paise: 5500,
    });
  } finally {
    db.close();
  }
});

test('published course with zero enrollments and zero refunds still counts', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO courses VALUES (1, 'inst-3', 4000);
    `);
    assert.deepEqual(getInstructorPayoutSummary(db, 'inst-3'), {
      instructor_id: 'inst-3',
      course_count: 1,
      enrollment_count: 0,
      gross_fee_paise: 0,
      refund_paise: 0,
      net_payout_paise: 0,
    });
  } finally {
    db.close();
  }
});

test('multi-course instructor aggregates accurately and isolates other instructors', () => {
  const db = createDb();
  try {
    db.exec(`
      INSERT INTO courses VALUES (1, 'inst-mix', 5000), (2, 'inst-mix', 2000), (3, 'inst-mix', 1000), (4, 'other', 8000);
      INSERT INTO enrollments VALUES (10, 1, 5000), (11, 1, 5000), (12, 2, 2000), (13, 4, 8000);
      INSERT INTO refunds VALUES (100, 1, 2000), (101, 4, 1000);
    `);
    assert.deepEqual(getInstructorPayoutSummary(db, 'inst-mix'), {
      instructor_id: 'inst-mix',
      course_count: 3,
      enrollment_count: 3,
      gross_fee_paise: 12000,
      refund_paise: 2000,
      net_payout_paise: 10000,
    });
  } finally {
    db.close();
  }
});

test('instructor with no courses returns zeroes and blank instructorId throws 400', () => {
  const db = createDb();
  try {
    assert.deepEqual(getInstructorPayoutSummary(db, 'inst-none'), {
      instructor_id: 'inst-none',
      course_count: 0,
      enrollment_count: 0,
      gross_fee_paise: 0,
      refund_paise: 0,
      net_payout_paise: 0,
    });
    assert.throws(
      () => getInstructorPayoutSummary(db, ''),
      (err) => err && err.status === 400
    );
  } finally {
    db.close();
  }
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "If a course has 3 enrollments and 2 refunds, how many rows does a direct INNER JOIN produce before COUNT and SUM run?",
        "Compute enrollment_count and gross_fee_paise in one CTE grouped by course_id, and refund_paise in a second CTE grouped by course_id.",
        "LEFT JOIN both CTEs onto courses c WHERE c.instructor_id = ?, use COUNT(c.id) for course_count and COALESCE(SUM(...), 0) for enrollment_count, gross_fee_paise, and refund_paise."
    ]$json$::jsonb,
    '11111111-1111-4111-8111-111111111106',
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 8 (Pair 3 Baseline Workbench): Cross-Tenant Order Cancellation (IDOR)
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111108',
    'auth-idor-order-cancel',
    'Close Cross-Tenant IDOR and State Guard in Order Cancellation',
    'node-sql',
    'workbench',
    'authorization',
    'medium',
    $md$### Incident Report
A security audit flagged `cancelOrder(db, currentUserId, orderId)`: it updates rows by `id` alone without checking ownership, letting any user cancel another customer's order. It also overwrites orders that are already `shipped`.

### Requirements
1. Validate `currentUserId` and `orderId` are non-empty strings (throw `err.status = 400`).
2. Scope writes strictly with `AND user_id = ?` and atomically require `AND status = 'pending'`.
3. When zero rows update, query by `id = ? AND user_id = ?`: throw `err.status = 404` if missing or owned by another user (never leaking another user's order state as `409`).
4. If the order belongs to `currentUserId` and is already `shipped` or `cancelled`, throw `err.status = 409`.
5. On success, return `{ status: 200, order }` with the updated record.$md$,
    $code$/**
 * Schema initialized before tests:
 *   CREATE TABLE orders (
 *     id TEXT PRIMARY KEY,
 *     user_id TEXT NOT NULL,
 *     status TEXT NOT NULL CHECK (status IN ('pending', 'shipped', 'cancelled')),
 *     total_paise INTEGER NOT NULL
 *   );
 */

function cancelOrder(db, currentUserId, orderId) {
  if (typeof currentUserId !== 'string' || !currentUserId.trim() || typeof orderId !== 'string' || !orderId.trim()) {
    const err = new Error('currentUserId and orderId are required');
    err.status = 400;
    throw err;
  }

  // BUG: missing user_id scoping (IDOR) and missing status = 'pending' atomic guard.
  const info = db
    .prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?")
    .run(orderId);

  if (info.changes === 0) {
    const err = new Error('ORDER_NOT_FOUND');
    err.status = 404;
    throw err;
  }

  const order = db
    .prepare('SELECT id, user_id, status, total_paise FROM orders WHERE id = ?')
    .get(orderId);

  return { status: 200, order };
}

module.exports = { cancelOrder };
$code$,
    $test$const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { cancelOrder } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'shipped', 'cancelled')),
      total_paise INTEGER NOT NULL
    );
    INSERT INTO orders VALUES ('ord-1', 'user-a', 'pending', 5000);
    INSERT INTO orders VALUES ('ord-2', 'user-a', 'shipped', 8000);
    INSERT INTO orders VALUES ('ord-3', 'user-a', 'cancelled', 3000);
    INSERT INTO orders VALUES ('ord-4', 'user-b', 'pending', 9000);
    INSERT INTO orders VALUES ('ord-5', 'user-b', 'shipped', 12000);
  `);
  return db;
}

test('owner can cancel their own pending order', () => {
  const db = createDb();
  try {
    const res = cancelOrder(db, 'user-a', 'ord-1');
    assert.equal(res.status, 200);
    assert.equal(res.order.id, 'ord-1');
    assert.equal(res.order.user_id, 'user-a');
    assert.equal(res.order.status, 'cancelled');
    const row = db.prepare('SELECT status FROM orders WHERE id = ?').get('ord-1');
    assert.equal(row.status, 'cancelled');
  } finally {
    db.close();
  }
});

test('cannot cancel another user pending order and returns 404', () => {
  const db = createDb();
  try {
    assert.throws(
      () => cancelOrder(db, 'user-a', 'ord-4'),
      (err) => err && err.status === 404
    );
    const row = db.prepare('SELECT status FROM orders WHERE id = ?').get('ord-4');
    assert.equal(row.status, 'pending');
  } finally {
    db.close();
  }
});

test('cross-tenant attempt on shipped order returns 404 without leaking 409 state', () => {
  const db = createDb();
  try {
    assert.throws(
      () => cancelOrder(db, 'user-a', 'ord-5'),
      (err) => err && err.status === 404
    );
    const row = db.prepare('SELECT status FROM orders WHERE id = ?').get('ord-5');
    assert.equal(row.status, 'shipped');
  } finally {
    db.close();
  }
});

test('owner attempting to cancel shipped or already cancelled order throws 409', () => {
  const db = createDb();
  try {
    assert.throws(
      () => cancelOrder(db, 'user-a', 'ord-2'),
      (err) => err && err.status === 409
    );
    assert.throws(
      () => cancelOrder(db, 'user-a', 'ord-3'),
      (err) => err && err.status === 409
    );
    assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get('ord-2').status, 'shipped');
  } finally {
    db.close();
  }
});

test('missing order throws 404 and blank inputs throw 400', () => {
  const db = createDb();
  try {
    assert.throws(
      () => cancelOrder(db, 'user-a', 'ord-missing'),
      (err) => err && err.status === 404
    );
    assert.throws(
      () => cancelOrder(db, '', 'ord-1'),
      (err) => err && err.status === 400
    );
    assert.throws(
      () => cancelOrder(db, 'user-a', '  '),
      (err) => err && err.status === 400
    );
  } finally {
    db.close();
  }
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "Checking ownership only after updating still modifies the victim's row. Both tenant ownership and allowed status belong in the UPDATE WHERE clause.",
        "Run UPDATE orders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending' and inspect info.changes.",
        "If info.changes === 0, SELECT status FROM orders WHERE id = ? AND user_id = ?. Throw 404 when no row is returned (hiding cross-user orders) and throw 409 when the owned row exists."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 9 (Pair 3 Variant Workbench): Multi-Tenant Invoice Voiding (IDOR)
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111109',
    'auth-idor-invoice-void',
    'Enforce Org Isolation and Paid-Invoice Guard on Invoice Voiding',
    'node-sql',
    'workbench',
    'authorization',
    'hard',
    $md$### Incident Report
In our multi-tenant billing API, `voidInvoice(db, orgId, invoiceId)` updates invoices solely by `invoiceId`. Tenants can void another organization's invoices and even overwrite already `paid` invoices.

### Requirements
1. Validate `orgId` and `invoiceId` are non-empty strings (throw `err.status = 400`).
2. Atomically enforce both tenant isolation (`AND org_id = ?`) and allowed state transition (`AND status IN ('draft', 'open')`) inside the `UPDATE` statement, setting `voided_at = datetime('now')`.
3. When zero rows update, check ownership via `WHERE id = ? AND org_id = ?`: throw `err.status = 404` if absent or owned by another org (never leak cross-tenant `paid` state as `409`).
4. If owned by `orgId` and already `paid` or `void`, throw `err.status = 409` without altering `voided_at`.
5. On success, return `{ status: 200, invoice }`.$md$,
    $code$/**
 * Schema initialized before tests:
 *   CREATE TABLE invoices (
 *     id TEXT PRIMARY KEY,
 *     org_id TEXT NOT NULL,
 *     status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'paid', 'void')),
 *     amount_paise INTEGER NOT NULL,
 *     voided_at TEXT
 *   );
 */

function voidInvoice(db, orgId, invoiceId) {
  if (typeof orgId !== 'string' || !orgId.trim() || typeof invoiceId !== 'string' || !invoiceId.trim()) {
    const err = new Error('orgId and invoiceId are required');
    err.status = 400;
    throw err;
  }

  // BUG: missing org_id tenant scoping (IDOR) and allows voiding already paid invoices.
  const info = db
    .prepare("UPDATE invoices SET status = 'void', voided_at = datetime('now') WHERE id = ?")
    .run(invoiceId);

  if (info.changes === 0) {
    const err = new Error('INVOICE_NOT_FOUND');
    err.status = 404;
    throw err;
  }

  const invoice = db
    .prepare('SELECT id, org_id, status, amount_paise, voided_at FROM invoices WHERE id = ?')
    .get(invoiceId);

  return { status: 200, invoice };
}

module.exports = { voidInvoice };
$code$,
    $test$const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { voidInvoice } = require('./solution');

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE invoices (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'paid', 'void')),
      amount_paise INTEGER NOT NULL,
      voided_at TEXT
    );
    INSERT INTO invoices VALUES ('inv-1', 'org-a', 'draft', 4000, NULL);
    INSERT INTO invoices VALUES ('inv-2', 'org-a', 'open', 7000, NULL);
    INSERT INTO invoices VALUES ('inv-3', 'org-a', 'paid', 9000, NULL);
    INSERT INTO invoices VALUES ('inv-4', 'org-a', 'void', 2000, '2026-01-01 00:00:00');
    INSERT INTO invoices VALUES ('inv-5', 'org-b', 'open', 15000, NULL);
    INSERT INTO invoices VALUES ('inv-6', 'org-b', 'paid', 20000, NULL);
  `);
  return db;
}

test('org can void its own draft and open invoices', () => {
  const db = createDb();
  try {
    const draftRes = voidInvoice(db, 'org-a', 'inv-1');
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.invoice.status, 'void');
    assert.equal(typeof draftRes.invoice.voided_at, 'string');
    assert.ok(draftRes.invoice.voided_at.length > 0);

    const openRes = voidInvoice(db, 'org-a', 'inv-2');
    assert.equal(openRes.status, 200);
    assert.equal(openRes.invoice.status, 'void');
    assert.ok(openRes.invoice.voided_at);
  } finally {
    db.close();
  }
});

test('cross-org void attempt on open invoice returns 404 and preserves state', () => {
  const db = createDb();
  try {
    assert.throws(
      () => voidInvoice(db, 'org-a', 'inv-5'),
      (err) => err && err.status === 404
    );
    const row = db.prepare('SELECT status, voided_at FROM invoices WHERE id = ?').get('inv-5');
    assert.equal(row.status, 'open');
    assert.equal(row.voided_at, null);
  } finally {
    db.close();
  }
});

test('cross-org attempt on paid invoice returns 404 without leaking 409', () => {
  const db = createDb();
  try {
    assert.throws(
      () => voidInvoice(db, 'org-a', 'inv-6'),
      (err) => err && err.status === 404
    );
    const row = db.prepare('SELECT status FROM invoices WHERE id = ?').get('inv-6');
    assert.equal(row.status, 'paid');
  } finally {
    db.close();
  }
});

test('same-org paid or already void invoice throws 409 and preserves original voided_at', () => {
  const db = createDb();
  try {
    assert.throws(
      () => voidInvoice(db, 'org-a', 'inv-3'),
      (err) => err && err.status === 409
    );
    assert.throws(
      () => voidInvoice(db, 'org-a', 'inv-4'),
      (err) => err && err.status === 409
    );
    const paidRow = db.prepare('SELECT status, voided_at FROM invoices WHERE id = ?').get('inv-3');
    assert.equal(paidRow.status, 'paid');
    assert.equal(paidRow.voided_at, null);
    const voidRow = db.prepare('SELECT voided_at FROM invoices WHERE id = ?').get('inv-4');
    assert.equal(voidRow.voided_at, '2026-01-01 00:00:00');
  } finally {
    db.close();
  }
});

test('missing invoice throws 404 and blank inputs throw 400', () => {
  const db = createDb();
  try {
    assert.throws(
      () => voidInvoice(db, 'org-a', 'inv-missing'),
      (err) => err && err.status === 404
    );
    assert.throws(
      () => voidInvoice(db, '', 'inv-1'),
      (err) => err && err.status === 400
    );
    assert.throws(
      () => voidInvoice(db, 'org-a', '   '),
      (err) => err && err.status === 400
    );
  } finally {
    db.close();
  }
});$test$,
    NULL,
    NULL,
    NULL,
    $json$[
        "Two rules must hold atomically in SQL: the invoice belongs to orgId, and its current status is still voidable ('draft' or 'open').",
        "Use UPDATE invoices SET status = 'void', voided_at = datetime('now') WHERE id = ? AND org_id = ? AND status IN ('draft', 'open').",
        "When info.changes === 0, query SELECT status FROM invoices WHERE id = ? AND org_id = ?. Throw 404 if missing (preventing cross-org existence/state leaks) and 409 if the org owns a paid or already void invoice."
    ]$json$::jsonb,
    '11111111-1111-4111-8111-111111111108',
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 10 (Spot-the-Bug Mobile Drill): Check-then-act race on seat booking
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111110',
    'spot-race-check-then-act',
    'Spot the Seat Overselling Race Condition',
    'node-sql',
    'spot-the-bug',
    'concurrency',
    'medium',
    $md$### Mobile Bug Drill
When 2 seats remain for a workshop and two students click **Book** at the exact same moment, both receive `{ ok: true, status: 200 }` and `seats_left` drops to `-2`.

Tap the **exact line** introducing the non-atomic update bug and select the true root cause.$md$,
    $code$function reserveSeats(db, eventId, count) {
  if (!Number.isSafeInteger(count) || count <= 0) {
    return { ok: false, status: 400 };
  }
  const event = db
    .prepare('SELECT seats_left FROM events WHERE id = ?')
    .get(eventId);
  if (!event || event.seats_left < count) {
    return { ok: false, status: 409 };
  }
  db.prepare('UPDATE events SET seats_left = seats_left - ? WHERE id = ?').run(count, eventId);
  return { ok: true, status: 200 };
}$code$,
    $test$const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE events (id TEXT PRIMARY KEY, seats_left INTEGER NOT NULL); INSERT INTO events VALUES ('ev-1', 1);");
const res = db.prepare('UPDATE events SET seats_left = seats_left - ? WHERE id = ? AND seats_left >= ?').run(2, 'ev-1', 2);
assert.equal(res.changes, 0);
db.close();
$test$,
    11,
    $json$[
        {
            "id": "opt_check_then_act",
            "label": "Reading seats_left in JS then running an unguarded UPDATE creates a check-then-act race (TOCTOU): concurrent requests can both pass the check and oversell seats. Guard the UPDATE with AND seats_left >= ? and check result.changes."
        },
        {
            "id": "opt_safe_integer_check",
            "label": "Number.isSafeInteger(count) always evaluates to false for small positive integers, rejecting valid bookings with status 400."
        },
        {
            "id": "opt_prepared_stmt_cache",
            "label": "Calling db.prepare(...) across requests returns stale seats_left values from SQLite's query planner cache instead of reading the current row."
        }
    ]$json$::jsonb,
    'opt_check_then_act',
    $json$[
        "Imagine Request A and Request B both execute line 6 before either executes line 11.",
        "Does the UPDATE statement itself verify that seats_left is still >= count at write time?",
        "Line 11 updates unconditionally by id alone. Add AND seats_left >= ? to the WHERE clause, pass count as the extra parameter, and return 409 if result.changes === 0."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;

-- ---------------------------------------------------------------------------
-- Task 11 (Spot-the-Bug Mobile Drill): SQL = NULL comparison bug
-- ---------------------------------------------------------------------------

INSERT INTO public.tasks (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    test_code,
    spot_bug_line,
    spot_options_json,
    spot_correct_option_id,
    hints_json,
    variant_of_task_id,
    is_active
) VALUES (
    '11111111-1111-4111-8111-111111111111',
    'spot-null-sql-comparison',
    'Spot the Empty Active Users Query Bug',
    'node-sql',
    'spot-the-bug',
    'sql-correctness',
    'easy',
    $md$### Mobile Bug Drill
An organization has 120 active users whose `deleted_at` column is `NULL`, yet `listActiveUsers` always returns `[]` with zero errors.

Tap the **exact line** causing every row to be filtered out and select the true root cause.$md$,
    $code$function listActiveUsers(db, orgId, limit = 50) {
  if (!orgId) {
    return [];
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const sql = `
    SELECT id, email, role, created_at
    FROM users
    WHERE org_id = ?
      AND deleted_at = NULL
    ORDER BY created_at DESC
    LIMIT ?
  `;
  return db.prepare(sql).all(orgId, safeLimit);
}$code$,
    $test$const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, org_id TEXT, deleted_at TEXT); INSERT INTO users VALUES (1, 'org-1', NULL), (2, 'org-1', NULL), (3, 'org-1', '2026-01-01');");
assert.equal(db.prepare('SELECT id FROM users WHERE org_id = ? AND deleted_at = NULL').all('org-1').length, 0);
assert.equal(db.prepare('SELECT id FROM users WHERE org_id = ? AND deleted_at IS NULL').all('org-1').length, 2);
db.close();
$test$,
    10,
    $json$[
        {
            "id": "opt_null_equality",
            "label": "In SQL three-valued logic, deleted_at = NULL always evaluates to UNKNOWN (never TRUE), silently filtering out every row. Use deleted_at IS NULL instead."
        },
        {
            "id": "opt_limit_clamp",
            "label": "Math.min(Math.max(Number(limit) || 50, 1), 100) converts safeLimit into a float, causing SQLite LIMIT ? to return zero rows."
        },
        {
            "id": "opt_order_by_desc",
            "label": "ORDER BY created_at DESC drops rows with ISO-8601 timestamp strings unless created_at is wrapped in CAST(created_at AS INTEGER)."
        }
    ]$json$::jsonb,
    'opt_null_equality',
    $json$[
        "Look closely at how SQL checks for the absence of a value compared to JavaScript ===.",
        "In SQLite (and PostgreSQL/MySQL), what does the expression NULL = NULL evaluate to?",
        "Line 10 uses deleted_at = NULL, which is always UNKNOWN in SQL WHERE clauses. Replace it with deleted_at IS NULL."
    ]$json$::jsonb,
    NULL,
    true
)
ON CONFLICT (slug) DO UPDATE SET
    title = EXCLUDED.title,
    stack = EXCLUDED.stack,
    mode = EXCLUDED.mode,
    concept_tag = EXCLUDED.concept_tag,
    difficulty = EXCLUDED.difficulty,
    scenario_md = EXCLUDED.scenario_md,
    starter_code = EXCLUDED.starter_code,
    test_code = EXCLUDED.test_code,
    spot_bug_line = EXCLUDED.spot_bug_line,
    spot_options_json = EXCLUDED.spot_options_json,
    spot_correct_option_id = EXCLUDED.spot_correct_option_id,
    hints_json = EXCLUDED.hints_json,
    variant_of_task_id = EXCLUDED.variant_of_task_id,
    is_active = EXCLUDED.is_active;
