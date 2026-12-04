import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  PlayCircle,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { resetDemoState } from '../services/civicService.js';

const DEMO_STEPS = [
  {
    step: 1,
    actor: 'Citizen (Asha Menon)',
    demoId: 'demo-citizen-1',
    route: '/citizen/submit',
    title: 'Report a blocked drainage issue',
    detail:
      'Submit a Drainage complaint with a photo (JPEG/PNG/WebP), GPS/map coordinates, and Ward 12.',
  },
  {
    step: 2,
    actor: 'Accountability Engine',
    demoId: 'demo-citizen-1',
    route: '/citizen',
    title: 'Automatic routing to Drainage Department',
    detail:
      'CivicLoop matches Drainage → Drainage Department, sets a 6h acceptance SLA, computes Priority Score, and logs complaint_events.',
  },
  {
    step: 3,
    actor: 'Officer (Rohan Kulkarni · Drainage)',
    demoId: 'demo-officer-drainage',
    route: '/officer',
    title: 'Accept responsibility formally',
    detail:
      'Switch to Drainage Officer Rohan, open the new case, and click "Accept Assignment" to stamp accepted_at ownership.',
  },
  {
    step: 4,
    actor: 'Officer (Rohan Kulkarni · Drainage)',
    demoId: 'demo-officer-drainage',
    route: '/officer',
    title: 'Start work & log progress',
    detail:
      'Click "Start Work", add an inspection/progress note, and observe the append-only timeline update.',
  },
  {
    step: 5,
    actor: 'Officer (Rohan Kulkarni · Drainage)',
    demoId: 'demo-officer-drainage',
    route: '/officer',
    title: 'Upload completion evidence',
    detail:
      'Upload a completion photo. Status moves to "Awaiting Verification"—officers are blocked from closing directly.',
  },
  {
    step: 6,
    actor: 'Citizen (Asha Menon)',
    demoId: 'demo-citizen-1',
    route: '/citizen',
    title: 'Dispute the resolution',
    detail:
      'Switch back to Citizen Asha, inspect the completion photo, and submit a dispute with reason + optional counter-evidence.',
  },
  {
    step: 7,
    actor: 'Administrator (Vikram Rao)',
    demoId: 'demo-admin-1',
    route: '/admin',
    title: 'Review dispute & inspect analytics',
    detail:
      'Switch to Admin Vikram to see the dispute alert, unaccepted assignment alerts, overdue cases, and recurring issue clusters.',
  },
  {
    step: 8,
    actor: 'Administrator (Vikram Rao)',
    demoId: 'demo-admin-1',
    route: '/admin',
    title: 'Reopen or reassign complaint',
    detail:
      'Reopen the disputed complaint for rework or reassign it to another department with a recorded justification.',
  },
];

export default function DemoGuidePage() {
  const { isDemoMode, signInDemoUser } = useAuth();
  const navigate = useNavigate();

  function launchStep(item) {
    if (isDemoMode) {
      signInDemoUser(item.demoId);
    }
    navigate(item.route);
  }

  function handleResetDemo() {
    resetDemoState();
    if (isDemoMode) {
      signInDemoUser('demo-citizen-1');
    }
    navigate('/citizen');
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f2942] text-white">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
            </span>
            <span className="text-base font-bold text-[#0f2942]">CivicLoop Demo Guide</span>
          </Link>
          <div className="flex items-center gap-2">
            {isDemoMode && (
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Demo Data
              </button>
            )}
            <Link
              to="/login"
              className="rounded-lg bg-[#0f2942] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#163759]"
            >
              Portal Login
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Simulated Hackathon Demonstration Dataset</p>
              <p className="mt-0.5">
                All preloaded profiles, wards, departments, and sample complaints in Demo Sandbox mode are
                explicitly simulated for hackathon walkthroughs and are never presented as live government records.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-6">
          <h1 className="text-2xl font-bold text-[#0f2942]">
            8-Step End-to-End Hackathon Demo Scenario
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Click any step below to jump directly into the right persona and portal view.
          </p>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {DEMO_STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0f2942] px-2.5 py-0.5 text-xs font-bold text-white">
                    Step {item.step}
                  </span>
                  <span className="text-xs font-semibold text-teal-700">{item.actor}</span>
                </div>
                <h2 className="mt-3 text-base font-bold text-slate-900">{item.title}</h2>
                <p className="mt-1 text-sm text-slate-600">{item.detail}</p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
                  Ready in sandbox
                </span>
                <button
                  type="button"
                  onClick={() => launchStep(item)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  Launch Step
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
