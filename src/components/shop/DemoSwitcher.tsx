import { confirmDiscard } from "./useDraftGuard";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  Shield,
  RotateCcw,
  ChevronUp,
  ChevronDown,
  Sparkles,
  UserCheck,
  Users,
  UserX,
  Layers,
} from "lucide-react";
import { $auth, loadExceptionScenarios, resetAllDemoData, switchDemoRole } from "@/lib/authStore";
import { $storageNotice, loadDemoDb, saveDemoDb } from "@/lib/demoDb";

const ROLE_BTNS = [
  { key: "guest", label: "Guest", icon: UserX, desc: "Browse & guest cart" },
  { key: "customer", label: "Customer", icon: UserCheck, desc: "Checkout & timeline" },
  { key: "support", label: "Support", icon: Users, desc: "Confirm quotes, receipts & refunds" },
  { key: "admin", label: "Admin", icon: Shield, desc: "Approvals, reversals & roles" },
] as const;

export default function DemoSwitcher() {
  const auth = useStore($auth);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [notice, setNotice] = useState("");
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [simPrice, setSimPrice] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMounted(true);
    setSimPrice(Boolean(loadDemoDb().simulatePriceChange));
  }, []);

  useEffect(() => {
    if (!open) return;
    // Tapping non-focusable content need not produce a blur with relatedTarget.
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        event.target instanceof Node &&
        root.current?.contains(event.target)
      ) {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  if (!mounted) return null;

  const activeKey = !auth.user ? "guest" : (auth.profile?.role ?? "customer");

  const handleRole = async (role: "guest" | "customer" | "support" | "admin") => {
    if (!confirmDiscard()) return;
    setBusy(true);
    try {
      if (!(await switchDemoRole(role))) {
        if ($storageNotice.get()) {
          setOpen(false);
          return;
        }
        setNotice(
          `No ${role} account available. Your role is unchanged. Use Admin → Staff Users to restore the role or reset demo data.`,
        );
        return;
      }
      setNotice("");
      if (window.matchMedia("(max-width: 1023px)").matches) {
        setOpen(false);
        trigger.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleSimPrice = () => {
    const db = loadDemoDb();
    db.simulatePriceChange = !db.simulatePriceChange;
    if (!saveDemoDb(db)) {
      setOpen(false);
      return;
    }
    setSimPrice(db.simulatePriceChange);
  };

  const handleLoadScenarios = async () => {
    if (!confirmDiscard()) return;
    setBusy(true);
    try {
      if (
        !window.confirm(
          "Replace current local demo data with the 3 base examples plus 3 exception scenarios (D204 payment correction, E519 in-progress cancellation, F831 refund review)?",
        )
      ) {
        return;
      }
      if (!(await loadExceptionScenarios())) {
        setOpen(false);
        return;
      }
      setNotice("");
      window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      if (
        !window.confirm(
          "Discard unsaved changes and replace all local demo orders, profiles and carts with the original examples?",
        )
      )
        return;
      if (!(await resetAllDemoData())) {
        setOpen(false);
        return;
      }
      setNotice("");
      window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={root} className="lg:fixed lg:bottom-4 lg:left-4 lg:z-[90]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        ref={trigger}
        aria-label={`DEMO · ${activeKey.toUpperCase()}`}
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-2 rounded-full border border-[#F0C75E]/45 bg-[#101625]/92 min-h-[40px] px-[8px] lg:px-3.5 py-[8px] text-[12px] font-bold text-[#F0C75E] shadow-lg backdrop-blur-md transition-colors hover:border-[#F0C75E] hover:bg-[#171f33]"
      >
        <span className="hidden lg:block h-2 w-2 rounded-full bg-[#4EB80D]" />
        <span>
          DEMO<span className="hidden lg:inline"> · {activeKey.toUpperCase()}</span>
        </span>
        <span className="hidden lg:inline">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </span>
      </button>
      {open && (
        <div className="fixed top-[64px] left-2 z-40 w-[min(330px,calc(100vw-16px))] max-h-[calc(100dvh-80px-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain lg:absolute lg:top-auto lg:bottom-full lg:left-0 lg:mb-2 rounded-[12px] border border-[#F0C75E]/35 bg-[#0e1424]/95 p-4 text-slate-200 shadow-2xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-2.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-[#F0C75E]">
                <Sparkles className="h-3.5 w-3.5" /> Portfolio Demo Controls
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-slate-300">
                Roles and permissions are simulated in this browser. Only the commercial version
                uses Supabase RLS.
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {ROLE_BTNS.map(({ key, label, icon: Icon, desc }) => {
              const active = activeKey === key;
              return (
                <button
                  key={key}
                  aria-pressed={active}
                  type="button"
                  disabled={busy}
                  onClick={() => handleRole(key)}
                  className={`cursor-pointer rounded-[8px] border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? "border-[#F0C75E] bg-[#F0C75E]/15 text-[#FDE68A]"
                      : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[12px] font-bold">
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </div>
                  <div className="mt-0.5 text-[12px] text-slate-300">{desc}</div>
                </button>
              );
            })}
          </div>

          {notice && (
            <p role="alert" className="mt-2 text-sm text-amber-200">
              {notice}
            </p>
          )}
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-white/10 bg-white/[0.02] px-2.5 py-2 text-[12px]">
            <span className="text-slate-300">
              Simulate +$15 on the first fixed-price item (TBD excluded)
            </span>
            <input
              type="checkbox"
              checked={simPrice}
              onChange={toggleSimPrice}
              className="h-4 w-4 accent-[#D9A33A]"
            />
          </label>

          <div className="mt-3 flex flex-wrap gap-1.5 text-[12px]">
            <a
              href="/orders"
              className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
            >
              My Orders
            </a>
            <a
              href="/staff/orders"
              className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
            >
              Staff Orders
            </a>
            <a
              href="/staff/users"
              className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
            >
              Staff Users
            </a>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleLoadScenarios}
            className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-[#F0C75E]/40 bg-[#F0C75E]/12 py-1.5 text-[12px] font-semibold text-[#FDE68A] hover:bg-[#F0C75E]/22 disabled:opacity-50"
          >
            <Layers className="h-3.5 w-3.5" /> Load Exception Scenarios
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleReset}
            className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-rose-400/30 bg-rose-500/10 py-1.5 text-[12px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
          </button>
        </div>
      )}
    </div>
  );
}
