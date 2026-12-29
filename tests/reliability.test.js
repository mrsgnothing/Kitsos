import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { PostgreSQLDatabase, pgDb } from '../src/utils/postgresDatabase.js';
import { tableStatements } from '../src/utils/database/schema.js';
import { pgConfig } from '../src/config/database/postgres.js';
import { initializeDatabase } from '../src/utils/database/wrapper.js';
import { formatWelcomeMessage } from '../src/utils/welcome.js';
import { getEconomyData, setEconomyData } from '../src/utils/economy.js';
import Economy from '../src/services/economyService.js';

test('welcome templates render one mention', () => {
  const data = { user: { toString: () => '<@123>' }, guild: { name: 'HQ' } };
  for (const template of ['{user}', '<@{user}>', '<@!{user.mention}>']) {
    assert.equal(formatWelcomeMessage(template + ' in {server}', data), '<@123> in HQ');
  }
});

test('production refuses memory fallback', async t => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = 'production';
  t.mock.method(pgDb, 'connect', async () => false);
  await assert.rejects(initializeDatabase(), /PostgreSQL unavailable/);
});

test('database errors never become fresh accounts or successful writes', async () => {
  const db = { get: async () => { throw Error('offline'); }, set: async () => false };
  await assert.rejects(getEconomyData({ db }, '1'.repeat(18), '2'.repeat(18)), /offline/);
  await assert.rejects(setEconomyData({ db }, '1'.repeat(18), '2'.repeat(18), {}), /write failed/);
});

test('wallet transactions', async t => {
  const database = new PostgreSQLDatabase();
  const url = process.env.KITSOS_TEST_DATABASE_URL;
  const schema = 'payment_test_' + process.pid + '_' + Date.now();
  if (url) {
    const pool = new pg.Pool({ connectionString: url, options: '-c search_path=' + schema });
    await pool.query('CREATE SCHEMA ' + schema);
    t.after(async () => {
      try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); }
      finally { await pool.end(); }
    });
    database.pool = pool;
  } else {
    const embedded = new PGlite();
    t.after(() => embedded.close());
    const query = embedded.query.bind(embedded);
    database.pool = { query, connect: async () => ({ query, release() {} }) };
  }
  database.isConnected = true;
  const table = pgConfig.tables.economy;
  for (const sql of tableStatements.slice(0, 2).concat(
    tableStatements.find(sql => sql.includes('EXISTS ' + table + ' (')))) {
    await database.pool.query(sql);
  }
  const client = { db: database };
  const [guild, a, b, c] = ['1','2','3','4'].map(x => x.repeat(18));
  const seed = async () => {
    for (const id of [a,b,c]) await setEconomyData(client, guild, id, { wallet: 100, bank: 33 });
  };
  const balances = async () => Promise.all([a,b,c].map(async id => {
    const row = await getEconomyData(client, guild, id);
    assert.equal(row.bank, 33);
    return row.wallet;
  }));
  const pay = (to, amount) => Economy.transferMoney(client, guild, a, to, amount);
  await seed();
  await t.test('both wallet changes commit together', async () => {
    assert.deepEqual(await pay(b, 25), { senderNewBalance: 75, receiverNewBalance: 125 });
    assert.deepEqual(await balances(), [75,125,100]);
  });
  await t.test('insufficient funds leave balances intact', async () => {
    await assert.rejects(pay(c, 80));
    assert.deepEqual(await balances(), [75,125,100]);
  });
  await t.test('a rejected recipient credit rolls back the debit', async () => {
    await database.pool.query('ALTER TABLE ' + table + ' ADD CONSTRAINT cap CHECK (balance <= 130)');
    await assert.rejects(pay(b, 10));
    assert.deepEqual(await balances(), [75,125,100]);
    await database.pool.query('ALTER TABLE ' + table + ' DROP CONSTRAINT cap');
  });
  if (url) await t.test('concurrent sessions preserve the total', async () => {
    await seed();
    await Promise.all([pay(b,25),pay(c,25)]);
    assert.deepEqual(await balances(), [50,125,125]);
    const results = await Promise.allSettled([pay(b,40),pay(c,40)]);
    assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
    const values = await balances();
    assert.equal(values[0], 10);
    assert.equal(values.reduce((x,y) => x+y), 300);
  });
});
