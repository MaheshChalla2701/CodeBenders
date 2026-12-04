import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const SQLITE_PATH = resolve("prisma/dev.db");
const TABLES = [
  { sqlite: "BusinessProfile", prisma: "businessProfile" },
  { sqlite: "Customer", prisma: "customer" },
  { sqlite: "Invoice", prisma: "invoice" },
  { sqlite: "InvoiceItem", prisma: "invoiceItem" },
  { sqlite: "InvoicePayment", prisma: "invoicePayment" },
  { sqlite: "Bill", prisma: "bill" },
  { sqlite: "BillOccurrence", prisma: "billOccurrence" },
];

if (!process.argv.includes("--confirm")) {
  throw new Error("Import stopped. Run `npm run db:import-sqlite` to confirm the import.");
}

if (!existsSync(SQLITE_PATH)) {
  throw new Error(`SQLite database not found: ${SQLITE_PATH}`);
}

if (!process.env.DATABASE_URL || !/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL)) {
  throw new Error("DATABASE_URL must point to the direct target PostgreSQL database.");
}

if (!process.env.DATABASE_URL_POOLED || !/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL_POOLED)) {
  throw new Error("DATABASE_URL_POOLED must point to the target PostgreSQL database pool.");
}

const sqlite = new DatabaseSync(SQLITE_PATH);
sqlite.exec("PRAGMA query_only = ON");

const client = new PrismaClient();

function readRows(table) {
  return sqlite.prepare(`SELECT * FROM "${table}"`).all().map((row) => {
    for (const [key, value] of Object.entries(row)) {
      if (value !== null && key.endsWith("At")) {
        const normalized = String(value).includes("T") ? String(value) : `${String(value).replace(" ", "T")}Z`;
        row[key] = new Date(normalized);
        if (Number.isNaN(row[key].getTime())) {
          throw new Error(`Invalid timestamp in ${table}.${key}`);
        }
      }
    }
    return row;
  });
}

try {
  const rowsByTable = TABLES.map((table) => ({ ...table, rows: readRows(table.sqlite) }));
  const targetCounts = await Promise.all(
    rowsByTable.map(({ prisma }) => client[prisma].count()),
  );

  if (targetCounts.some((count) => count > 0)) {
    throw new Error("Target PostgreSQL database is not empty. Import was stopped to avoid mixing or overwriting data.");
  }

  await client.$transaction(async (tx) => {
    for (const { prisma, rows } of rowsByTable) {
      if (rows.length > 0) {
        await tx[prisma].createMany({ data: rows });
      }
    }
  });

  const importedCounts = await Promise.all(
    rowsByTable.map(({ prisma }) => client[prisma].count()),
  );
  for (const [index, { sqlite: table, rows }] of rowsByTable.entries()) {
    if (importedCounts[index] !== rows.length) {
      throw new Error(`Import count mismatch for ${table}: expected ${rows.length}, found ${importedCounts[index]}.`);
    }
  }

  console.log("SQLite data imported into PostgreSQL:");
  for (const { sqlite: table, rows } of rowsByTable) {
    console.log(`  ${table}: ${rows.length}`);
  }
} finally {
  sqlite.close();
  await client.$disconnect();
}
