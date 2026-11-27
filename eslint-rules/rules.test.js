// Tests des règles ESLint maison (RuleTester branché sur Vitest).
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';
import local from './index.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: 'module' } });

tester.run('no-sql-concat', local.rules['no-sql-concat'], {
  valid: [
    "db.prepare('SELECT * FROM products WHERE id = ?')",
    'tx.get(`SELECT 1`)',
    "tx.run('INSERT INTO t VALUES (?)', [name])",
    'conn.exec(migration.sql)',
  ],
  invalid: [
    {
      code: 'db.prepare(`SELECT * FROM t WHERE name = ${name}`)',
      errors: [{ messageId: 'dynamic' }],
    },
    { code: "tx.all('SELECT * FROM t ORDER BY ' + sort)", errors: [{ messageId: 'dynamic' }] },
    { code: "tx.run(['DELETE FROM', t].join(' '))", errors: [{ messageId: 'dynamic' }] },
  ],
});

tester.run('no-async-in-tx', local.rules['no-async-in-tx'], {
  valid: [
    'withTx((tx) => tx.run(sql))',
    'deps.withTx(function (tx) { return 1; })',
    'async function f() { await x; }',
  ],
  invalid: [
    {
      code: 'withTx(async (tx) => { await send(); })',
      errors: [{ messageId: 'asyncFn' }, { messageId: 'awaitInTx' }],
    },
    { code: 'deps.withTx(async function (tx) {})', errors: [{ messageId: 'asyncFn' }] },
  ],
});
