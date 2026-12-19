# Shoe detector — Node.js website + Supabase + Vercel

Detects **sneaker (M1), boots (M2), sandal (M3)** in uploaded images, batches and live camera.
Inference runs **in the browser** (ONNX Runtime Web, YOLO11n 320×320). Accounts, detection history, feedback and roles are stored in **Supabase**. Deployed on **Vercel** from **GitHub**.

```
Browser ──► public/ (static site, served by Vercel / server.js)
   │            ├─ detector.js + models/*.onnx   (inference in the browser)
   │            └─ js/*.js                        (UI, router, API calls)
   └──► Supabase (Auth + Postgres + Row Level Security): profiles, detections, feedback
```

## 1. Create the Supabase project (once)
1. https://supabase.com → **New project** (any name/region, set a database password and keep it private).
2. **Authentication → Providers → Email**: turn **Confirm email OFF** (easier for testing/demo). Save.
3. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**. (Creates the 3 tables, security rules and the sign-up trigger.)
4. **Project Settings → API**: copy the **Project URL** and the **anon public** key. (Never use or share the `service_role` key.)

## 2. Run it on your computer
```
cd shoe-detector-supabase
copy public\config.example.js public\config.js      (Windows)   — then open config.js and paste the URL + anon key
npm start
```
Open http://localhost:3000 → **Create account**.
Make yourself the administrator: Supabase **SQL Editor**:
```sql
update public.profiles set role = 'admin' where email = 'YOUR_EMAIL_HERE';
```
Sign out and in again — the **Admin** menu appears.

## 3. GitHub
```
git init
git add .
git commit -m "Shoe detector website"
git branch -M main
git remote add origin https://github.com/YOUR_NAME/shoe-detector.git
git push -u origin main
```
(`public/config.js` is in `.gitignore`, so your keys are not uploaded. The anon key is public by design anyway, but keep the habit.)

## 4. Vercel
1. https://vercel.com → **Add New → Project** → import the GitHub repository.
2. Framework Preset: **Other**. Build Command: `npm run build`. Output Directory: `public`. (These are also in `vercel.json`.)
3. **Environment Variables** (Settings): `SUPABASE_URL` and `SUPABASE_ANON_KEY` with your values → **Deploy**.
4. In Supabase → **Authentication → URL Configuration**, set **Site URL** to your Vercel address.
5. Open the Vercel URL in a private window, register, run all three models.

## Feature map (exam Part B)
| # | Feature | Where |
|---|---|---|
| 1 | Dashboard | `#/dashboard` — js/views-data.js `V.dashboard` |
| 2 | Authentication | login/register — js/main.js, js/api.js (Supabase Auth) |
| 3 | User management | `#/admin` — js/views-admin.js (admin-only by Row Level Security) |
| 4 | Model selection | Detect → Model (M1/M2/M3/all) — models.json |
| 5 | Image upload | Detect → Images |
| 6 | Live camera | Detect → Live camera |
| 7 | Multiple images | Detect → choose several files |
| 8 | Boxes/labels/scores | `U.drawBoxes` in js/ui.js |
| 9 | Threshold | Detect → slider (re-runs the image) |
| 10 | Counting | count chips on every result |
| 11 | History | `#/history`, reopen a record |
| 12 | Search / filters | History filters |
| 13 | Analytics | `#/analytics` (Chart.js) |
| 14 | Model performance | `#/performance` — reads `public/metrics.json` |
| 15 | Inference time | ms on each result; saved with each record |
| 16 | Download annotated image | result card / record page |
| 17 | Reports | History → Export CSV / Report (PDF) |
| 18 | Feedback | record page → Feedback |
| 19 | No object message | result card |
| 20 | Database | Supabase tables (supabase/schema.sql) |
| 21 | Responsive | CSS breakpoints (desktop/tablet/phone) |
| 22 | Errors | bad file type/size, damaged image, camera denied, processing failure |
| 23 | Model information | `#/models` |
| 24 | GitHub | repository |
| 25 | Vercel | deployed URL |

**Inference timing** = pre-processing + model run + post-processing in the browser, measured with `performance.now()`. It excludes downloading the model, network, and saving to the database.

## Adding your real evaluation numbers (feature 14)
Run `tools/collect_evidence.py` once per model with `--site <this folder>` (see the evidence kit README). It writes `public/metrics.json` and `public/metrics/*`. Commit and redeploy.

## Retraining / replacing a model
`python tools/export_models.py sneaker.pt boots.pt sandal.pt` → replaces `public/models/*.onnx`. Class order for each model is in `public/models.json`.

## Files
```
public/index.html, style.css, detector.js     page, styles, ONNX inference
public/js/                                    api.js ui.js views-*.js main.js
public/models/*.onnx   public/models.json     model files + registry (names, info)
public/metrics.json                           evaluation results shown on Performance page
public/vendor/                                onnxruntime-web, supabase-js, chart.js (self-hosted)
supabase/schema.sql                           tables + security rules
build.js  vercel.json  server.js              config writer, Vercel settings, local server
```
Environment variable names: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (placeholders only — never commit real secrets).
