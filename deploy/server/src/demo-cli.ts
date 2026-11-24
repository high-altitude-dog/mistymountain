// 6.2 demo data from the command line, for the operator: `node dist/demo-cli.js add|count`.
// Same generator and transaction as POST /api/admin/demo; audited as 'system'. Removal stays in Settings.
import pg from 'pg';
import { addDemo, addDemoSurvey } from './demo.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const counts = async (c: pg.PoolClient) => (await c.query('SELECT (SELECT count(*) FROM events WHERE demo)::int events, (SELECT count(*) FROM sandbag WHERE demo)::int sandbag, (SELECT count(*) FROM attempts WHERE demo)::int attempts, (SELECT count(*) FROM survey_responses WHERE demo)::int survey')).rows[0];
const cmd = process.argv[2];
const client = await pool.connect();
try {
  if (cmd === 'count') console.log(JSON.stringify(await counts(client)));
  else if (cmd === 'add') {
    await client.query('BEGIN');
    if ((await client.query('SELECT 1 FROM events WHERE demo LIMIT 1')).rowCount) {
      // Events from before 5.3 are already there: add only the survey rows, once.
      if ((await client.query('SELECT 1 FROM survey_responses WHERE demo LIMIT 1')).rowCount) throw new Error('Demo data is already there. Remove it first.');
      const sv = await addDemoSurvey(client);
      await client.query('COMMIT');
      console.log(JSON.stringify(sv));
    } else {
      const admin = (await client.query("SELECT code FROM staff WHERE role='admin' AND active ORDER BY code LIMIT 1")).rows[0]?.code;
      if (!admin) throw new Error('No active admin account');
      const staff = (await client.query("SELECT code FROM staff WHERE role='staff' ORDER BY code")).rows.map(r => r.code);
      if (!staff.length) staff.push(admin);
      const n = await addDemo(client, staff, admin);
      await client.query("INSERT INTO audit(who,action,detail) VALUES('system','demo data added (CLI, requested by the user)',$1)", [JSON.stringify(n)]);
      await client.query('COMMIT');
      console.log(JSON.stringify(n));
    }
  } else { console.error('usage: demo-cli add|count'); process.exitCode = 2; }
} catch (e) { await client.query('ROLLBACK').catch(() => {}); console.error(String(e)); process.exitCode = 1; }
finally { client.release(); await pool.end(); }
