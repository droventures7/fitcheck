import cron from "node-cron";
import { pool } from "../db.js";

// Every night at 03:00, expire unpaid orders older than 24h.
export function startJobs() {
  cron.schedule("0 3 * * *", async () => {
    await pool.query("update orders set status = 'expired' where status = 'pending' and created_at < now() - interval '24 hours'");
  });
  // Warm the cache every 5 minutes (in-process timer).
  setInterval(async () => {
    await pool.query("select 1");
  }, 5 * 60 * 1000);
}
