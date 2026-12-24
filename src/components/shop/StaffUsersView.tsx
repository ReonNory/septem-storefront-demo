import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { Users, ShieldAlert, ArrowLeft, RefreshCw, Check } from "lucide-react";
import { $auth, isAdminRole, type UserProfile } from "@/lib/authStore";
import {
  fetchAllProfilesForAdmin,
  updateUserRoleByAdmin,
} from "@/lib/ordersApi";
import { USER_ROLE_META, type UserRole } from "@/lib/config";
import { useHydrated } from "./useHydrated";

const ALL_ROLES: UserRole[] = ["customer", "support", "admin", "booster"];

export default function StaffUsersView() {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [draftRoles, setDraftRoles] = useState<Record<string, UserRole>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const admin = isAdminRole(auth.profile?.role);

  const loadProfiles = async () => {
    setLoading(true);
    setError(null);
    const res = await fetchAllProfilesForAdmin();
    setLoading(false);
    if (!res.ok) {
      setError(res.error || "Failed to load users.");
      return;
    }
    setProfiles(res.profiles);
    const map: Record<string, UserRole> = {};
    for (const p of res.profiles) map[p.id] = p.role;
    setDraftRoles(map);
  };

  useEffect(() => {
    if (!hydrated || !auth.initialized) return;
    if (!auth.user || !admin) {
      setLoading(false);
      return;
    }
    void loadProfiles();
  }, [hydrated, auth.initialized, auth.user?.id, admin]);

  if (!hydrated || !auth.initialized) {
    return (
      <div className="mx-auto max-w-[1040px] px-[24px] py-[40px] text-slate-400">
        Checking permissions...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px]">
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <h1 className="text-[24px] font-extrabold text-white">
            Admin Sign-In Required
          </h1>
          <p className="mt-[6px] text-[14px] text-slate-400">
            Switch to Admin via the DEMO pill at bottom-left to manage roles.
          </p>
          <a
            href="/login?next=/staff/users"
            className="mt-[18px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Sign In
          </a>
        </div>
      </div>
    );
  }

  if (!admin) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px]">
        <div className="rounded-[12px] border border-rose-400/35 bg-rose-500/10 p-[30px] text-center">
          <ShieldAlert className="mx-auto h-[36px] w-[36px] text-rose-300" />
          <h1 className="mt-[12px] text-[22px] font-extrabold text-white">
            Admin Only
          </h1>
          <p className="mt-[8px] text-[14px] text-rose-200">
            Account &amp; role management is restricted to Admins. Support accounts can manage orders but cannot access user accounts or assign roles.
          </p>
          <div className="mt-[20px] flex justify-center gap-[10px]">
            <a
              href="/staff/orders"
              className="rounded-full bg-[#D9A33A] px-[20px] py-[8px] text-[13px] font-bold text-[#181104] hover:bg-[#F0C75E]"
            >
              Go to Staff Orders
            </a>
            <a
              href="/account"
              className="rounded-full border border-white/20 px-[20px] py-[8px] text-[13px] font-bold text-white"
            >
              My Account
            </a>
          </div>
        </div>
      </div>
    );
  }

  const handleSaveRole = async (userId: string) => {
    const nextRole = draftRoles[userId];
    if (userId === auth.user?.id && nextRole !== "admin") {
      setError("You cannot demote your own admin account from this page.");
      return;
    }

    setSavingId(userId);
    setSavedId(null);
    setError(null);
    const res = await updateUserRoleByAdmin(userId, nextRole);
    setSavingId(null);
    if (!res.ok || !res.profile) {
      setError(res.error || "Failed to update role.");
      return;
    }
    setProfiles((prev) =>
      prev.map((p) => (p.id === userId ? res.profile! : p)),
    );
    setSavedId(userId);
    setTimeout(() => {
      setSavedId((curr) => (curr === userId ? null : curr));
    }, 2000);
  };

  return (
    <div className="mx-auto max-w-[1040px] px-[24px] py-[34px]">
      <a
        href="/staff/orders"
        className="inline-flex items-center gap-[6px] text-[13px] font-semibold text-slate-400 hover:text-white"
      >
        <ArrowLeft className="h-[14px] w-[14px]" /> Back to Staff Orders
      </a>

      <div className="mt-[10px] flex flex-wrap items-center justify-between gap-[12px]">
        <div>
          <h1 className="flex items-center gap-[10px] text-[28px] font-extrabold text-white">
            <Users className="h-[26px] w-[26px] text-[#F0C75E]" />
            Account Roles
          </h1>
          <p className="mt-[4px] text-[13px] text-slate-400">
            Assign Admin, Support, Customer, or Coach roles (enforced via RLS in production).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadProfiles()}
          className="inline-flex cursor-pointer items-center gap-[6px] rounded-full border border-white/15 bg-white/[0.04] px-[14px] py-[8px] text-[12px] font-bold text-slate-200 hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
        >
          <RefreshCw className={`h-[14px] w-[14px] ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mt-[16px] rounded-[8px] border border-rose-400/35 bg-rose-500/10 p-[12px] text-[13px] text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <p className="mt-[26px] text-[14px] text-slate-400">Loading accounts...</p>
      ) : (
        <div className="mt-[22px] space-y-[10px]">
          {profiles.map((p) => {
            const roleMeta = USER_ROLE_META[p.role];
            const isSelf = p.id === auth.user?.id;
            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-[14px] rounded-[10px] border border-white/10 bg-[#111827]/80 p-[16px]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-[8px]">
                    <span className="text-[15px] font-bold text-white">
                      {p.display_name || "Unnamed"}
                    </span>
                    <span
                      className={`rounded-full border px-[9px] py-[1px] text-[11px] font-bold ${roleMeta.badgeClass}`}
                    >
                      {roleMeta.label}
                    </span>
                    {isSelf && (
                      <span className="rounded bg-white/10 px-[6px] py-[1px] text-[10px] font-semibold text-slate-300">
                        You
                      </span>
                    )}
                  </div>
                  <div className="mt-[4px] text-[12px] text-slate-400">
                    {p.email}
                    {p.discord_username ? ` · Handle: ${p.discord_username}` : ""}
                    {" · "}Joined {new Date(p.created_at).toLocaleDateString()}
                  </div>
                </div>

                <div className="flex items-center gap-[8px]">
                  <select
                    value={draftRoles[p.id] ?? p.role}
                    disabled={isSelf}
                    onChange={(e) =>
                      setDraftRoles((prev) => ({
                        ...prev,
                        [p.id]: e.target.value as UserRole,
                      }))
                    }
                    className="rounded-[7px] border border-white/15 bg-[#0f1422] px-[10px] py-[7px] text-[13px] font-semibold text-white outline-none focus:border-[#F0C75E] disabled:opacity-50"
                  >
                    {ALL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {USER_ROLE_META[r].label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={isSelf || savingId === p.id}
                    onClick={() => void handleSaveRole(p.id)}
                    className="inline-flex cursor-pointer items-center gap-[5px] rounded-full bg-[#D9A33A] px-[14px] py-[7px] text-[12px] font-bold text-[#181104] hover:bg-[#F0C75E] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {savedId === p.id ? (
                      <>
                        <Check className="h-[14px] w-[14px]" /> Saved
                      </>
                    ) : savingId === p.id ? (
                      "..."
                    ) : (
                      "Save"
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
