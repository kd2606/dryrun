-- DryRun Seed Data (Sprint 1A)
-- 3 placement-grade Node.js + SQLite debugging tasks.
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
