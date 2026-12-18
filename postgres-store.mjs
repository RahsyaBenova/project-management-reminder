import pg from 'pg';

export function createPool(connectionString,ca) {
  if (!connectionString) throw new Error('EVENTS_DATABASE_URL is required.');
  const url = new URL(connectionString);
  // Keep certificate verification enabled even if a provider copied sslmode
  // or file-path parameters into the supplied connection string.
  for (const key of ['sslmode','sslcert','sslkey','sslrootcert','ssl']) url.searchParams.delete(key);
  return new pg.Pool({
    connectionString:url.href,
    ssl:{rejectUnauthorized:true,...(ca ? {ca} : {})},
    max:3,
    idleTimeoutMillis:10000,
    connectionTimeoutMillis:6000
  });
}

// Both hosted versions use the same SQL operations. This adapter gives them
// positional PostgreSQL parameters and keeps the Supabase schema private.
export function postgresStore(pool) {
  async function transaction(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path TO focus_event_kit, pg_catalog');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {client.release();}
  }

  return {
    prepare(sql) {
      let index = 0;
      const query = sql.replace(/\?/g,() => '$' + ++index);
      return {bind(...parameters) {
        const execute = client => client.query(query,parameters);
        return {
          execute,
          first:() => transaction(async client => (await execute(client)).rows[0] || null),
          all:() => transaction(async client => ({results:(await execute(client)).rows})),
          run:() => transaction(async client => ({meta:{changes:(await execute(client)).rowCount}}))
        };
      }};
    },
    batch(operations) {
      return transaction(async client => {
        const results = [];
        for (const operation of operations) {
          results.push({meta:{changes:(await operation.execute(client)).rowCount}});
        }
        return results;
      });
    }
  };
}
