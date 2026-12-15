import { Pool } from 'pg';

export function testDatabaseUrl() {
  const value = process.env.TEST_DATABASE_URL;
  if (!value || !/(^test_|_test$)/.test(new URL(value).pathname.slice(1))) {
    throw new Error('Set TEST_DATABASE_URL to a disposable Postgres database named test_* or *_test.');
  }
  return value;
}

export async function deleteTestAccounts(db: Pool, emails: readonly string[]) {
  await db.query('DELETE FROM "user" WHERE email = ANY($1::text[])', [emails]);
}
