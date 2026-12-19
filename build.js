// Writes public/config.js from environment variables (used by Vercel: Build Command = npm run build).
// Locally: either export SUPABASE_URL / SUPABASE_ANON_KEY before `npm start`,
// or copy public/config.example.js to public/config.js and edit it.
const fs = require("fs");
const path = require("path");
const out = path.join(__dirname, "public", "config.js");
const url = process.env.SUPABASE_URL || "";
const key = process.env.SUPABASE_ANON_KEY || "";
if (url && key) {
  fs.writeFileSync(out, `window.APP_CONFIG = ${JSON.stringify({ SUPABASE_URL: url, SUPABASE_ANON_KEY: key }, null, 2)};\n`);
  console.log("config.js written from environment variables.");
} else if (fs.existsSync(out)) {
  console.log("Environment variables not set; keeping existing public/config.js.");
} else {
  fs.copyFileSync(path.join(__dirname, "public", "config.example.js"), out);
  console.log("WARNING: SUPABASE_URL / SUPABASE_ANON_KEY not set. Wrote an empty config.js.");
}
