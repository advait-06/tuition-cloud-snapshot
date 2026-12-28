// Local operator tool only. No HTTP routes, database credentials or plaintext files.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  openSync,
  closeSync,
  fstatSync,
  fsyncSync,
  writeFileSync,
  readFileSync,
  linkSync,
  unlinkSync,
  constants,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const magic = Buffer.from("TUITION1");
const cap = 128 * 1024 * 1024;
export function backup(args, key, dir, input) {
  const dump = spawnSync("docker", args, {
    input,
    maxBuffer: cap,
    timeout: 120000,
    cwd: dirname(fileURLToPath(import.meta.url)),
  });
  if (
    dump.status !== 0 ||
    dump.error ||
    dump.stdout.subarray(0, 5).toString() !== "PGDMP"
  )
    throw Error("Dump failed or exceeded local size limit");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(magic);
  const name = join(
    dir,
    "tuition-" +
      new Date().toISOString().replaceAll(":", "-") +
      "-" +
      randomUUID() +
      ".tbackup",
  );
  const temp = name + ".partial";
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      for (const part of [
        magic,
        iv,
        cipher.update(dump.stdout),
        cipher.final(),
        cipher.getAuthTag(),
      ])
        writeFileSync(fd, part);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
      dump.stdout.fill(0);
    }
    linkSync(temp, name);
  } finally {
    unlinkSync(temp);
  }
  return name;
}
export function unseal(path, key) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 41 || stat.size > cap + 36)
      throw Error("Invalid archive size");
    const bytes = readFileSync(fd);
    if (!bytes.subarray(0, 8).equals(magic)) throw Error("Unknown archive");
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(8, 20));
    cipher.setAAD(magic);
    cipher.setAuthTag(bytes.subarray(-16));
    const data = cipher.update(bytes.subarray(20, -16));
    try {
      cipher.final();
    } catch {
      data.fill(0);
      throw Error("Archive authentication failed");
    }
    return data;
  } finally {
    closeSync(fd);
  }
}
export function privateFile(keyPath, size) {
  const fd = openSync(keyPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let key;
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      (size ? stat.size !== size : stat.size > 4096) ||
      stat.mode & 0o077 ||
      stat.uid !== process.getuid()
    )
      throw Error("Expected private configuration file owned by operator");
    key = readFileSync(fd);
  } finally {
    closeSync(fd);
  }
  return key;
}
if (import.meta.main) {
  const [action, keyPath, target] = process.argv.slice(2);
  if (!["save", "verify"].includes(action) || !target)
    throw Error("Use save KEY_FILE DIRECTORY or verify KEY_FILE ARCHIVE");
  const key = privateFile(keyPath, 32);
  try {
    const path =
      action === "save"
        ? backup(
            [
              "compose",
              "--env-file",
              ".env",
              "exec",
              "-T",
              "db",
              "pg_dump",
              "-U",
              "postgres",
              "-Fc",
              "tuition_local",
            ],
            key,
            target,
          )
        : target;
    unseal(path, key).fill(0);
    console.log("Verified", path);
  } finally {
    key.fill(0);
  }
}
