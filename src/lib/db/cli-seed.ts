import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initializeLocalSqliteSchema } from "./local-schema";
import { LOCAL_DEMO_CREDENTIALS, seedDemoDatabase } from "./seed-data";

const dataDir = process.env.LOCAL_DATA_DIR
  ? path.resolve(process.env.LOCAL_DATA_DIR)
  : path.join(process.cwd(), ".data");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, "rcg_khata_demo.sqlite");
const db = new DatabaseSync(dbPath);
initializeLocalSqliteSchema(db);
seedDemoDatabase(db, true);
db.close();

console.log(`Seeded RCG Purchasing & Vendor Khata OS local SQLite database at: ${dbPath}`);
console.log("LOCAL DEMO CREDENTIALS (development only):");
console.log(`  Admin:      ${LOCAL_DEMO_CREDENTIALS.adminEmail} / ${LOCAL_DEMO_CREDENTIALS.adminPassword}`);
console.log(`  Accountant: ${LOCAL_DEMO_CREDENTIALS.accountantEmail} / ${LOCAL_DEMO_CREDENTIALS.accountantPassword}`);
