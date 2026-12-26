// Single-instance lock for a gateway data directory.
import fs from "node:fs";
import path from "node:path";

export function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && err.code === "ESRCH") return false;
    return true;
  }
}

function lockPathFor(dataDir) {
  return path.join(dataDir, ".gateway.lock");
}

function writeLock(lockPath, pid) {
  const payload = JSON.stringify({ pid, startedAt: new Date().toISOString() }) + "\n";
  fs.writeFileSync(lockPath, payload, { flag: "wx", mode: 0o600 });
}

function readHolder(lockPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    const pid = Number(parsed?.pid);
    if (!Number.isInteger(pid) || pid <= 0) return { corrupt: true, pid: null };
    return { corrupt: false, pid };
  } catch {
    return { corrupt: true, pid: null };
  }
}

export function acquireInstanceLock(dataDir, { pid = process.pid, isPidAlive = defaultIsPidAlive } = {}) {
  if (!dataDir) return { ok: false, code: "DATA_DIR_REQUIRED" };
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = lockPathFor(dataDir);
  const release = () => {
    try {
      if (!fs.existsSync(lockPath)) return { ok: true, released: false };
      const holder = readHolder(lockPath);
      if (holder.pid !== pid) return { ok: true, released: false };
      fs.unlinkSync(lockPath);
      return { ok: true, released: true };
    } catch {
      return { ok: true, released: false };
    }
  };

  try {
    writeLock(lockPath, pid);
    return { ok: true, lockPath, pid, staleCleaned: false, release };
  } catch (err) {
    if (!err || err.code !== "EEXIST") throw err;
  }

  const holder = readHolder(lockPath);
  if (!holder.corrupt && isPidAlive(holder.pid)) {
    return { ok: false, code: "DATA_DIR_LOCKED", lockPath, holderPid: holder.pid };
  }

  try { fs.unlinkSync(lockPath); } catch (err) {
    if (!err || err.code !== "ENOENT") throw err;
  }
  try {
    writeLock(lockPath, pid);
    return { ok: true, lockPath, pid, staleCleaned: true, release };
  } catch (err) {
    if (err && err.code === "EEXIST") {
      const again = readHolder(lockPath);
      return { ok: false, code: "DATA_DIR_LOCKED", lockPath, holderPid: again.pid };
    }
    throw err;
  }
}
