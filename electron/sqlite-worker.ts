import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { serveWorker } from "./worker-rpc";

function openDatabase(filename: string) {
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    db.exec("BEGIN IMMEDIATE");
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 0) {
      db.exec(
        "CREATE TABLE launch_count (id INTEGER PRIMARY KEY CHECK (id = 1), count INTEGER NOT NULL); PRAGMA user_version = 1;",
      );
    } else if (version !== 1) {
      throw new Error("Unsupported database version: " + version);
    }
    db.exec("COMMIT");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function sqliteMethods(db: DatabaseSync) {
  return {
    recordLaunch() {
      db.prepare(
        "INSERT INTO launch_count VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET count = count + 1",
      ).run();
    },
    readLaunchCount() {
      return Number(db.prepare("SELECT count FROM launch_count WHERE id = 1").get()?.count ?? 0);
    },
    close() {
      db.close();
    },
  };
}

export type SQLiteMethods = ReturnType<typeof sqliteMethods>;

if (parentPort) serveWorker(parentPort, sqliteMethods(openDatabase(workerData as string)));
