// Google Drive for desktop handles upload. This verifies the local sync folder only.
import { basename, join } from "node:path";
import {
  constants,
  openSync,
  closeSync,
  fsyncSync,
  readFileSync,
  writeFileSync,
  fstatSync,
  realpathSync,
  statSync,
  readdirSync,
  lstatSync,
  renameSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { unseal } from "./backup.mjs";

function bytes(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.size > 128 * 1024 * 1024 + 36)
      throw Error("Invalid archive");
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function replicate(local, destination, current, key) {
  if (
    realpathSync(destination) !== destination ||
    !statSync(destination).isDirectory() ||
    realpathSync(local) === destination
  )
    throw Error("Check Drive folder");
  const names = new Set(readdirSync(destination));
  const archives = readdirSync(local).filter((n) =>
    /^tuition-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-f0-9-]{36}\.tbackup$/.test(
      n,
    ),
  );
  if (!archives.includes(basename(current)))
    throw Error("Expected a dated backup");
  let written = 0;
  for (const n of archives.sort().reverse()) {
    if (names.has(n) && n !== basename(current)) continue;
    const source = join(local, n),
      target = join(destination, n);
    const encrypted = bytes(source);
    unseal(source, key).fill(0);
    if (!names.has(n)) {
      const partial = join(destination, randomUUID() + ".partial");
      const fd = openSync(partial, "wx", 0o600);
      try {
        writeFileSync(fd, encrypted);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      if (
        !bytes(partial).equals(encrypted) ||
        lstatSync(target, { throwIfNoEntry: false })
      )
        throw Error("Archive copy conflict");
      renameSync(partial, target);
      written++;
    }
    if (!bytes(target).equals(encrypted))
      throw Error("Drive file differs. Original untouched.");
    unseal(target, key).fill(0);
  }
  return written;
}
