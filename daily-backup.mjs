import { replicate } from "./drive-copy.mjs";
// Run on the operator's machine. No credentials in arguments or container config.
import { backup, privateFile, unseal } from "./backup.mjs";
import { execFileSync } from "node:child_process";
import { statSync, readdirSync } from "node:fs";
import { join } from "node:path";
const [folder, dir, drive] = process.argv.slice(2).filter(v => v !== "--fresh");
for (const path of [folder, dir]) {
  const stat = statSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error("Private operator folders required");
}
const day = new Date().toISOString().slice(0, 10);
const key = privateFile(join(folder, "archive.backup-key"), 32);
const { host, password } = JSON.parse(
  privateFile(join(folder, "reader.json")).toString(),
);
if (
  !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) ||
  !/^[0-9a-f]{64}$/.test(password)
)
  throw Error("Invalid backup configuration");
const existing = !process.argv.includes("--fresh") && readdirSync(dir).sort().reverse().find(
  (f) => f.startsWith("tuition-" + day + "T") && f.endsWith(".tbackup"),
);
const image = "postgres:17-alpine";
const file = existing
  ? join(dir, existing)
  : backup(
      [
        "run",
        "--rm",
        "--pull=never",
        "-i",
        "-e",
        "PGSSLMODE=verify-full",
        "-e",
        "PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt",
        "-e",
        "PGCONNECT_TIMEOUT=10",
        image,
        "sh",
        "-ec",
        'read -r PGPASSWORD; export PGPASSWORD; exec pg_dump -h "$1" -U tuition_backup -d tuition -Fc --schema=tuition --schema=public --enable-row-security --exclude-table-data=tuition.staff_sessions --inserts --rows-per-insert=100',
        "dump",
        host,
      ],
      key,
      dir,
      password + "\n",
    );
const data = unseal(file, key);
try {
  const toc = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "--pull=never",
      "--network=none",
      "-i",
      image,
      "pg_restore",
      "--list",
    ],
    { input: data, encoding: "utf8", timeout: 60000 },
  );
  for (const t of [
    "students",
    "attendance_records",
    "attendance_events",
    "institute_settings",
    "planned_absences",
    "memberships",
    "staff_auth",
    "face_templates",
    "audit_logs",
    "setup_requests",
  ]) {
    if (!toc.includes("TABLE DATA tuition " + t + " "))
      throw Error("Missing table " + t);
  }
  if (toc.includes("TABLE DATA tuition staff_sessions "))
    throw Error("Unexpected session data");
  console.log(new Date().toISOString(), "Verified encrypted archive", file);
  if (drive) {
    const count = replicate(dir, drive, file, key);
    console.log(
      new Date().toISOString(),
      "Verified Drive desktop copy",
      count,
      "new archives",
    );
  }
} finally {
  data.fill(0);
  key.fill(0);
}
