// Verify a daily backup in a disposable, isolated PostgreSQL 17 cluster only.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { privateFile, unseal } from "./backup.mjs";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
const [keyPath, file] = process.argv.slice(2);
const key = privateFile(keyPath, 32),
  input = unseal(file, key);
const docker = (args, input) =>
  execFileSync("docker", args, {
    input,
    timeout: 120000,
    env: { ...process.env, POSTGRES_PASSWORD: randomBytes(32).toString("hex") },
  })
    .toString()
    .trim();
const id = docker([
  "run",
  "--rm",
  "--pull=never",
  "--network=none",
  "-d",
  "-e",
  "POSTGRES_PASSWORD",
  "postgres:17-alpine",
]);
try {
  const run = (...args) => docker(["exec", id, ...args]);
  for (let i = 0; i < 40; i++) {
    try {
      run("pg_isready", "-h", "127.0.0.1", "-U", "postgres");
      break;
    } catch {
      await pause(500);
    }
  }
  const sql = (s) =>
    run("psql", "-XAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-c", s);
  sql(
    "ALTER SCHEMA public RENAME TO empty_template; CREATE ROLE cloud_admin; CREATE ROLE neon_superuser; CREATE ROLE tuition_owner; CREATE ROLE tuition_api; CREATE ROLE tuition_backup; CREATE ROLE tuition_console;",
  );
  docker(
    [
      "exec",
      "-i",
      id,
      "pg_restore",
      "-U",
      "postgres",
      "--single-transaction",
      "-d",
      "postgres",
    ],
    input,
  );
  assert.equal(sql("SELECT count(*) FROM tuition.staff_sessions"), "0");
  assert.equal(
    sql(
      "SELECT count(*) FROM public.schema_migrations WHERE name='010_staff.sql'",
    ),
    "1",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class WHERE relnamespace='tuition'::regnamespace AND relforcerowsecurity AND relrowsecurity",
    ),
    "11",
  );
  console.log("Isolated restore passed. No logged-in staff sessions restored.");
} finally {
  key.fill(0);
  input.fill(0);
  docker(["stop", "-t", "1", id]);
}
