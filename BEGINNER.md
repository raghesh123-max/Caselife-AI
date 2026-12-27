# Caseleaf AI — Beginner Setup & Deployment Guide

Welcome to **Caseleaf AI**, a private legal research workspace tailored initially for Indian lawyers and law students. This guide explains everything in plain language—no prior cloud experience required.

> **Important honesty note about this workspace:**
> This project runs as a single full-stack **React + Vite + Express (`server.ts`)** application so it stays compatible with the existing folder structure and preview environment (preserving all starter files without breaking the preview server). It includes complete **Supabase** integration code and **`SETUP.sql`** for live cloud Auth, Storage, and PostgreSQL (`pgvector`), plus live **Gemini API** calls via `@google/genai`. When Supabase keys are not yet configured, it falls back cleanly to a clearly labeled **local preview mode** so you can still test registration, uploads, noisy scan inspection, citations, exports, and user isolation safely.

---

## 1. The Four Environment Variables (Exact Order)

Never paste secret keys into chat or commit `.env` files to Git. Configure these exact four variable names in Vercel (or your hosting provider's Secrets panel) in this order:

| Order | Variable Name | Visibility | Purpose |
| --- | --- | --- | --- |
| 1 | `NEXT_PUBLIC_SUPABASE_URL` | Public (safe in browser) | Your Supabase project URL (`https://xxxx.supabase.co`). |
| 2 | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public (safe in browser) | Your Supabase publishable/anon key for user-scoped sign-in and RLS queries. |
| 3 | `SUPABASE_SECRET_KEY` | **Server-only** | Your Supabase service/secret key for privileged server tasks and signed downloads. Never expose in browser code. |
| 4 | `GEMINI_API_KEY` | **Server-only** | Your Google AI / Gemini API key used only by server routes for analysis, embeddings, OCR vision, and audio transcription. |

---

## 2. Step-by-Step Supabase Setup (Live Cloud Mode)

1. **Create a Supabase project** at [supabase.com](https://supabase.com). Pick a nearby region (for India, **Mumbai `ap-south-1`** or **Singapore `ap-southeast-1`**).
2. **Run `SETUP.sql`**:
   - Open your Supabase dashboard → **SQL Editor** → **New Query**.
   - Copy the entire contents of `SETUP.sql` from the root of this folder and paste it into the editor.
   - Click **Run**. This creates all tables, the `pgvector` extension, hybrid search indexes, row-level security (RLS) policies, and the private storage bucket `caseleaf-documents`.
3. **Configure Email Redirects (Site URL)**:
   - Go to **Authentication → URL Configuration**.
   - Set **Site URL** to your live app URL (for example, `https://your-app.vercel.app`).
   - Add your local/preview callback URLs under **Redirect URLs** so email confirmation and password reset links land back in your app.
4. **Copy the Keys**:
   - Go to **Project Settings → API Keys**.
   - Put the Project URL into `NEXT_PUBLIC_SUPABASE_URL`, the Publishable/Anon key into `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and the Secret/Service Role key into `SUPABASE_SECRET_KEY`.
5. **Confirm Email Provider**:
   - Under **Authentication → Providers → Email**, make sure Email sign-in and email confirmations are turned on.

---

## 3. Running Locally (Without Live Keys)

```bash
npm install
npm run build
npm run dev
```

Open `http://localhost:3000`.
- Without Supabase keys, Caseleaf AI stores data in `.data/caseleaf-store.json` (excluded from Git).
- Every account you register has **scrypt-hashed passwords**, **in-memory Bearer session tokens**, and strict **per-user and per-case isolation** on the server.
- Click **"Load Sample Case"** after signing in to explore the fictional Indian commercial contract dispute (**Kavya Textiles Pvt. Ltd. v. Horizon Logistics India LLP**) with contradictory notices, noisy OCR invoices, missing price schedules, and timestamped audio transcripts.

---

## 4. Background / Resumable Indexing Jobs

Caseleaf AI processes uploaded files in bounded batches (`3` pages/chunks per step, up to `3` automatic retries) so large briefs or scanned PDFs do not freeze the app:
- Documents move cleanly through: `Queued → Extracting → Cleaning → Indexing → Ready`.
- A document is marked **Ready** only after extraction, cleaning, chunking, and indexing finish.
- If a job fails (for example, a corrupted file or a temporary Gemini rate limit), open **Knowledge Base** and click **Retry**.
- Deleting or disabling a document immediately removes it from search results, citations, and purges derived pages/chunks.

---

## 5. Quotas, Costs & Limits

- **File upload cap**: 25 MB per file (PDF, scanned PDF, DOCX, TXT, Markdown, XLSX, CSV, PNG/JPG/WebP, MP3/WAV/WebM/MP4).
- **Gemini API quotas**: On free tiers, rate limits (HTTP `429 RESOURCE_EXHAUSTED`) may occur during large batch OCR or embedding runs. Wait a minute or switch to a lower-latency model like `gemini-3.5-flash-lite` in **Settings**, or turn on **Local Search Only** to keep searching offline without calling Gemini.
- **Website Sources safety**: Public URL and sitemap imports block private/internal IP addresses (`localhost`, `127.0.0.1`, `10.x`, `172.16.x`, `192.168.x`, `169.254.169.254`) and non-HTTP schemes.

---

## 6. Vercel Deployment Checklist (Manual — No Auto-Deploy)

1. Push this repository to GitHub (double-check `.env` and `.data/` are ignored by `.gitignore`).
2. Import the repository into Vercel.
3. Add the four environment variables in the exact order shown in Section 1.
4. Note for serverless Vercel hosting: Vercel's filesystem is ephemeral, so live production deployments **must** use Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`) for persistent Auth, Storage, and PostgreSQL (`pgvector`).
5. Run your production build verification: `npm run build` and `npm run lint`.

---

## 7. Troubleshooting

- **"Gemini unavailable" in Chat or Settings**: Check that `GEMINI_API_KEY` is configured on the server, then open **Settings → Test Connection**. You can switch to **Local Search Only** anytime to continue reviewing uploaded passages.
- **PDF highlight says "Approximate precision"**: Scanned pages or OCR text without native PDF coordinates cannot draw a pixel-exact box; Caseleaf AI clearly discloses this and highlights the cleaned passage in the side panel instead of guessing.
- **Password reset link does not arrive**: In local preview mode without Supabase, password reset shows an in-app confirmation token directly (simulated). In live Supabase mode, verify your **Site URL** and SMTP settings in the Supabase dashboard.
- **Next.js App Router note**: Because this workspace preserves the starter React + Vite + Express (`server.ts`) setup rather than wiping existing template files, server endpoints live in Express routes under `/api/*` inside `server.ts`. All database tables, RLS policies, and storage rules in `SETUP.sql` work identically with Next.js App Router if you later migrate routes to `app/api/*/route.ts`.
