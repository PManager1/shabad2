// Bani server: saves the daily counts in MongoDB.
//
// Run it:   npm start          (from inside the server folder)
// Needs a file called .env in this folder with MONGODB_URL=...   (see .env.example)

import "dotenv/config";
import express from "express";
import { MongoClient } from "mongodb";

// ===== Settings =====
const PORT       = Number(process.env.PORT) || 3000;
const USER_ID    = process.env.BANI_USER_ID || "jay";   // every record gets this user id (change later)
const MONGO_URL  = process.env.MONGODB_URL;
const COLLECTION = "bani_daily_counts";                  // the collection (like a table) in MongoDB
const INDEX_NAME = "bani_user_date_unique";              // makes sure one user has only one record per date
const DEFAULT_DB = "bani_practice";                      // used only if the Mongo URL has no database name

if (!MONGO_URL) {
  console.error("MONGODB_URL is missing. Make a file called .env in this folder (copy .env.example) and paste your Mongo URL in it.");
  process.exit(1);
}

// The database name: BANI_DB_NAME in .env, or the name written inside the Mongo URL, or bani_practice
function pickDbName() {
  if (process.env.BANI_DB_NAME) return process.env.BANI_DB_NAME;
  const m = MONGO_URL.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/);
  return m ? decodeURIComponent(m[1]) : DEFAULT_DB;
}

// ===== Checks on what the page sends us =====

// A date must look like 2026-12-24 and be a real day (not 2026-02-31).
// We allow up to one day ahead of the server clock, because of time zones.
function isValidDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  if (d.getUTCFullYear() < 2000) return false;
  return d.getTime() <= Date.now() + 24 * 60 * 60 * 1000;
}

// counts must look like { "japji": 3, "aarti": 0 }: whole numbers, 0 or more.
// Returns a clean copy, or null if something is wrong.
function cleanCounts(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.length > 200) return null;
  const out = {};
  for (const k of keys) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(k)) return null;       // no dots or $ in names (MongoDB does not like them)
    const v = input[k];
    if (!Number.isInteger(v) || v < 0 || v > 10000000) return null;
    out[k] = v;
  }
  return out;
}

// ===== Connect to MongoDB, then start the server =====
const client = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 5000 });   // give up after 5 seconds, so the page shows an error fast
const dbName = pickDbName();

try {
  await client.connect();
} catch (err) {
  console.error("Could not connect to MongoDB:", err.message);
  process.exit(1);
}

const col = client.db(dbName).collection(COLLECTION);
await col.createIndex({ userId: 1, date: 1 }, { unique: true, name: INDEX_NAME });

const app = express();
app.use(express.json({ limit: "100kb" }));

// Save the counts for one day. Same address for the first save and for every later save of that day:
// if there is no record for that date it is created (201), otherwise it is replaced (200).
app.put("/api/counts/:date", async function (req, res, next) {
  try {
    const date = req.params.date;
    if (!isValidDate(date)) {
      return res.status(400).json({ error: "The date must look like 2026-12-24 and cannot be in the future." });
    }
    const counts = cleanCounts(req.body && req.body.counts);
    if (!counts) {
      return res.status(400).json({ error: "counts must be an object of whole numbers, like {\"japji\": 3}." });
    }

    const now = new Date();
    const result = await col.updateOne(
      { userId: USER_ID, date: date },
      {
        $set: { counts: counts, updatedAt: now },    // replaces the whole counts of that day
        $setOnInsert: { createdAt: now }             // only set the first time
      },
      { upsert: true }
    );

    const created = result.upsertedCount === 1;
    res.status(created ? 201 : 200).json({ status: created ? "created" : "updated", userId: USER_ID, date: date });
  } catch (err) { next(err); }
});

// Read one day. 404 if nothing was saved for that date.
app.get("/api/counts/:date", async function (req, res, next) {
  try {
    if (!isValidDate(req.params.date)) {
      return res.status(400).json({ error: "The date must look like 2026-12-24." });
    }
    const doc = await col.findOne({ userId: USER_ID, date: req.params.date }, { projection: { _id: 0 } });
    if (!doc) return res.status(404).json({ error: "Nothing saved for this date." });
    res.json(doc);
  } catch (err) { next(err); }
});

// Read all saved days, oldest first. Optional: ?from=2026-12-01&to=2026-12-31
app.get("/api/counts", async function (req, res, next) {
  try {
    const query = { userId: USER_ID };
    const range = {};
    if (req.query.from) {
      if (!isValidDate(req.query.from)) return res.status(400).json({ error: "from must look like 2026-12-01." });
      range.$gte = req.query.from;
    }
    if (req.query.to) {
      if (!isValidDate(req.query.to)) return res.status(400).json({ error: "to must look like 2026-12-31." });
      range.$lte = req.query.to;
    }
    if (range.$gte || range.$lte) query.date = range;

    const docs = await col.find(query, { projection: { _id: 0 } }).sort({ date: 1 }).limit(5000).toArray();
    res.json(docs);
  } catch (err) { next(err); }
});

// The global count: all saved days added up. Nothing is stored for this, it is worked out each time,
// so it is always right (even after you replace a day).
app.get("/api/totals", async function (req, res, next) {
  try {
    const docs = await col.find({ userId: USER_ID }, { projection: { _id: 0, counts: 1 } }).toArray();
    const perBani = {};
    let grandTotal = 0;
    for (const doc of docs) {
      for (const [id, n] of Object.entries(doc.counts || {})) {
        perBani[id] = (perBani[id] || 0) + n;
        grandTotal += n;
      }
    }
    res.json({ userId: USER_ID, days: docs.length, grandTotal: grandTotal, perBani: perBani });
  } catch (err) { next(err); }
});

// Anything else under /api
app.use("/api", function (req, res) {
  res.status(404).json({ error: "Unknown address." });
});

// Errors: the page shows the "error" text
app.use(function (err, req, res, next) {
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "The data sent was not valid JSON." });
  }
  console.error(err);
  res.status(500).json({ error: "The server could not reach the database. Check that MongoDB is running." });
});

// Listen only on this computer (127.0.0.1), so nobody else on your network can reach it while you test
app.listen(PORT, "127.0.0.1", function () {
  console.log("Bani server is running at http://127.0.0.1:" + PORT);
  console.log("Database: " + dbName + "   Collection: " + COLLECTION + "   User: " + USER_ID);
});
