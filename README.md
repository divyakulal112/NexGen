# CivicLoop — Accountable Civic Grievance Management

> **Tagline:** Every complaint deserves an accountable resolution.  
> **Core Principle:** No complaint should become an orphan case.

CivicLoop is a React + Vite + Tailwind CSS + Supabase civic grievance management platform enforcing ward-aware auto-routing, formal departmental acceptance SLAs, append-only audit timelines, evidence-backed closure, citizen dispute review, and geographic recurring-issue detection.

---

## Project Folder Structure

```text
NexGen/
├── .env.example
├── vercel.json
├── supabase/
│   ├── schema.sql                  # 8 core tables, triggers, append-only timeline, RLS & Storage
│   └── seed.sql                    # Sample departments, wards & officer/admin setup notes
├── tests/
│   ├── accountability.test.js      # Priority formula, routing, transitions, SLA, clustering, upload checks
│   └── lifecycle.test.js           # End-to-end 8-step demo scenario & role/transfer invariants
└── src/
    ├── App.jsx                     # React Router routes & role-protected portals
    ├── index.css                   # Tailwind CSS v4 + Leaflet styles + navy/teal theme
    ├── components/
    │   ├── ComplaintTimeline.jsx   # Lifecycle stepper + append-only complaint_events trail
    │   ├── LeafletMap.jsx          # OpenStreetMap picker & multi-marker/hotspot map
    │   ├── PortalLayout.jsx        # Responsive shell + honest live/demo backend banner
    │   ├── PriorityBreakdown.jsx   # 40/30/20/10 priority explanation + override indicator
    │   ├── ProtectedRoute.jsx      # Role-based route guard (citizen, officer, admin)
    │   ├── StatCard.jsx
    │   └── StatusBadge.jsx
    ├── context/
    │   ├── AuthContext.jsx         # Supabase Auth + Demo Sandbox session management
    │   └── authContextValue.js
    ├── data/
    │   └── demoData.js             # Explicitly labelled Simulated Hackathon Demo Dataset
    ├── hooks/
    │   ├── useAuth.js
    │   └── useCivicBundle.js
    ├── lib/
    │   ├── accountability.js       # Routing, priority formula, state machine, recurring detector
    │   ├── constants.js
    │   ├── portalNav.js
    │   └── supabase.js             # Safe env-driven Supabase client & connection detector
    ├── pages/
    │   ├── LandingPage.jsx
    │   ├── LoginPage.jsx
    │   ├── RegisterPage.jsx
    │   ├── DemoGuidePage.jsx
    │   ├── citizen/
    │   │   ├── CitizenDashboardPage.jsx
    │   │   ├── SubmitComplaintPage.jsx
    │   │   ├── CitizenComplaintDetailPage.jsx
    │   │   └── CitizenHistoryPage.jsx
    │   ├── officer/
    │   │   ├── OfficerDashboardPage.jsx
    │   │   └── OfficerCasePage.jsx
    │   └── admin/
    │       ├── AdminDashboardPage.jsx
    │       └── AdminGovernancePanels.jsx
    └── services/
        └── civicService.js         # Live Supabase operations + isolated Demo Sandbox store
```

---

## Required Environment Variables

Create `NexGen/.env` from `.env.example`:

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
```

> **Security:** Never place your Supabase `service_role` key in `.env` or any `VITE_` variable.

When `.env` is missing or uses placeholder values, CivicLoop explicitly displays a **Simulated Demo Sandbox** banner and never pretends a live database is connected.

---

## Database Setup Instructions (Supabase)

1. Create a new project in [Supabase](https://supabase.com).
2. Open **SQL Editor** and run `supabase/schema.sql`. This creates:
   - Tables: `departments`, `areas`, `profiles`, `complaints`, `assignments`, `complaint_events`, `evidence`, `feedback`
   - Triggers: `handle_new_user` (always defaults signups to `citizen`), `guard_profile_privilege_columns`, `prevent_complaint_event_mutation` (append-only `complaint_events`), and `validate_complaint_transition` (blocks officer self-closure and enforces `completion` evidence before `awaiting_verification`)
   - Row Level Security policies for `citizen`, `officer`, and `admin`
   - Public-read / authenticated-upload `complaint-evidence` Storage bucket (JPEG/PNG/WebP, 5 MB limit)
3. Run `supabase/seed.sql` to populate the 5 departments and 4 sample wards.
4. Create officer and admin accounts in **Authentication → Users** and promote their `role` / `department_id` in `public.profiles` (examples included at the bottom of `supabase/seed.sql`).

---

## Run Locally

```bash
cd NexGen
npm install
npm run dev
```

Run checks:

```bash
npm test
npm run lint
npm run build
```

---

## Deploy to Vercel + Supabase

1. Push the repository to GitHub/GitLab/Bitbucket and import the `NexGen` root directory in Vercel.
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Project Settings → Environment Variables.
3. `vercel.json` is included so React Router SPA routes (`/citizen`, `/officer`, `/admin`, `/demo`) resolve cleanly.

---

## Hackathon Demo Guide (8-Step Walkthrough)

Visit `/demo` in the running app (or click **Demo Guide**) to jump between personas (`Asha Menon`, `Rohan Kulkarni`, `Meera Nair`, `Vikram Rao`) using clearly labelled simulated data:

1. **Citizen (`Asha Menon`)** reports a blocked drainage issue with photo & GPS location.
2. **Accountability Engine** auto-routes `Drainage → Drainage Department` with a 6h acceptance SLA.
3. **Officer (`Rohan Kulkarni`)** accepts formal responsibility.
4. **Officer (`Rohan Kulkarni`)** starts work and updates progress.
5. **Officer (`Rohan Kulkarni`)** uploads completion evidence (`awaiting_verification`).
6. **Citizen (`Asha Menon`)** disputes the resolution with reason & counter-evidence.
7. **Administrator (`Vikram Rao`)** reviews the dispute, analytics, overdue alerts, and recurring clusters.
8. **Administrator (`Vikram Rao`)** reopens or reassigns the complaint with a recorded justification.

---

## Known Limitations

- **Live Supabase integration not executed against a remote project here:** Supabase URL/anon key were not present in this workspace, so live network auth/RLS queries against a hosted Supabase instance still require you to supply `.env` credentials and run `supabase/schema.sql` + `supabase/seed.sql`.
- **SLA escalation sweep:** Triggered on demand from the Admin Console (`Run SLA Escalation Sweep`); for automatic background sweeps in production, pair with a Supabase Edge Function / `pg_cron` job.
- **Bundle chunk size:** Vite reports a single >500 kB JS chunk due to Recharts and Leaflet bundled together.
