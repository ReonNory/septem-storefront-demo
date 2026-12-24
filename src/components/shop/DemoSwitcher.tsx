import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { Shield, RotateCcw, ChevronUp, ChevronDown, Sparkles, UserCheck, Users, UserX } from "lucide-react";
import { $auth, resetAllDemoData, switchDemoRole } from "@/lib/authStore";
import { loadDemoDb, saveDemoDb } from "@/lib/demoDb";

const ROLE_BTNS = [
  { key: "guest", label: "Guest", icon: UserX, desc: "Browse & guest cart" },
  { key: "customer", label: "Customer", icon: UserCheck, desc: "Checkout & My Orders" },
  { key: "support", label: "Support", icon: Users, desc: "Confirm TBD quotes" },
  { key: "admin", label: "Admin", icon: Shield, desc: "Full console + roles" },
] as const;

export default function DemoSwitcher() {
  const auth = useStore($auth);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [simPrice, setSimPrice] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMounted(true);
    setSimPrice(Boolean(loadDemoDb().simulatePriceChange));
  }, []);

  if (!mounted) return null;

  const activeKey = !auth.user ? "guest" : (auth.profile?.role ?? "customer");

  const handleRole = async (role: "guest" | "customer" | "support" | "admin") => {
    setBusy(true);
    try {
      await switchDemoRole(role);
    } finally {
      setBusy(false);
    }
  };

  const toggleSimPrice = () => {
    const db = loadDemoDb();
    db.simulatePriceChange = !db.simulatePriceChange;
    saveDemoDb(db);
    setSimPrice(db.simulatePriceChange);
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      await resetAllDemoData();
      setSimPrice(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed bottom-4 left-4 z-[90] font-sans">
      {open && (
        <div className="mb-2 w-[300px] rounded-[12px] border border-[#F0C75E]/35 bg-[#0e1424]/95 p-4 text-slate-200 shadow-2xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-2.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-[#F0C75E]">
                <Sparkles className="h-3.5 w-3.5" /> Portfolio Demo Controls
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                100% client-side mock DB (<code className="text-slate-300">localStorage</code>). Switch roles to test RLS &amp; admin flows.
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            {ROLE_BTNS.map(({ key, label, icon: Icon, desc }) => {
              const active = activeKey === key;
              return (
                <button
                  key={key}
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
                  <div className="mt-0.5 text-[10px] text-slate-400">{desc}</div>
                </button>
              );
            })}
          </div>

          <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-white/10 bg-white/[0.02] px-2.5 py-2 text-[11px]">
            <span className="text-slate-300">Simulate price change on checkout</span>
            <input
              type="checkbox"
              checked={simPrice}
              onChange={toggleSimPrice}
              className="h-4 w-4 accent-[#D9A33A]"
            />
          </label>

          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            <a href="/orders" className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]">
              My Orders
            </a>
            <a href="/staff/orders" className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]">
              Staff Orders
            </a>
            <a href="/staff/users" className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]">
              Staff Users
            </a>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleReset}
            className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-rose-400/30 bg-rose-500/10 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-2 rounded-full border border-[#F0C75E]/45 bg-[#101625]/92 px-3.5 py-2 text-[12px] font-bold text-[#F0C75E] shadow-lg backdrop-blur-md transition-colors hover:border-[#F0C75E] hover:bg-[#171f33]"
      >
        <span className="h-2 w-2 rounded-full bg-[#4EB80D]" />
        <span>DEMO · {activeKey.toUpperCase()}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}
