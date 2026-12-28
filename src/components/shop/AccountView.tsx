import { useHydrated } from "./useHydrated";
import { useState, useEffect, type FormEvent } from "react";
import { useStore } from "@nanostores/react";
import { Heart, ShoppingCart, Package, ShieldCheck, Users, LogOut, Check } from "lucide-react";
import { $auth, isAdminRole, isStaffRole, signOut, updateMyProfile } from "@/lib/authStore";
import { $cart, getCartSummary } from "@/lib/cartStore";
import { $favorites } from "@/lib/favoritesStore";
import { USER_ROLE_META } from "@/lib/config";
import SetupBanner from "./SetupBanner";

export default function AccountView() {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const cart = useStore($cart);
  const favorites = useStore($favorites);

  const [displayName, setDisplayName] = useState("");
  const [discordUsername, setDiscordUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.display_name || "");
      setDiscordUsername(auth.profile.discord_username || "");
    }
  }, [auth.profile]);

  if (!hydrated || !auth.initialized) {
    return (
      <div className="mx-auto max-w-[960px] px-[24px] py-[40px] text-slate-400">
        Loading account...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/75 p-[32px] text-center">
          <h1 className="text-[26px] font-extrabold text-white">Sign in to view your account</h1>
          <p className="mt-[10px] text-[14px] text-slate-400">
            Track your orders, manage saved services, and sync your cart across devices.
          </p>
          <div className="mt-[24px] flex flex-wrap justify-center gap-[12px]">
            <a
              href="/login?next=/account"
              className="rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
            >
              Sign In
            </a>
            <a
              href="/register?next=/account"
              className="rounded-full border border-white/20 px-[24px] py-[10px] text-[14px] font-bold text-white hover:border-[#F0C75E]/60 hover:text-[#F0C75E]"
            >
              Create Account
            </a>
          </div>
        </div>
      </div>
    );
  }

  const role = auth.profile?.role || "customer";
  const roleMeta = USER_ROLE_META[role];
  const staff = isStaffRole(role);
  const admin = isAdminRole(role);
  const { totalCount } = getCartSummary(cart);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrMsg(null);
    const res = await updateMyProfile({
      display_name: displayName,
      discord_username: discordUsername,
    });
    setSaving(false);
    if (!res.ok) {
      setErrMsg(res.error || "Failed to update profile.");
      return;
    }
    setSavedMsg("Profile saved.");
  };

  const handleLogout = async () => {
    await signOut();
    window.location.href = "/";
  };

  return (
    <div className="mx-auto max-w-[960px] px-[24px] py-[34px]">
      <div className="flex flex-wrap items-center justify-between gap-[14px]">
        <div>
          <h1 className="text-[30px] font-extrabold text-white">My Account</h1>
          <div className="mt-[6px] flex flex-wrap items-center gap-[10px] text-[13px] text-slate-400">
            <span>{auth.user.email}</span>
            <span
              className={`rounded-full border px-[10px] py-[2px] text-[11px] font-bold ${roleMeta.badgeClass}`}
            >
              {roleMeta.label}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex cursor-pointer items-center gap-[7px] rounded-full border border-white/15 bg-white/[0.04] px-[16px] py-[8px] text-[13px] font-bold text-slate-200 transition-colors hover:border-rose-400/50 hover:text-rose-300"
        >
          <LogOut className="h-[15px] w-[15px]" />
          Sign Out
        </button>
      </div>

      {/* 快捷入口卡片 */}
      <div className="mt-[26px] grid gap-[14px] sm:grid-cols-2 lg:grid-cols-3">
        <a
          href="/orders"
          className="group rounded-[10px] border border-white/10 bg-[#111827]/75 p-[20px] transition-colors hover:border-[#F0C75E]/50"
        >
          <Package className="h-[22px] w-[22px] text-[#F0C75E]" />
          <h2 className="mt-[12px] text-[17px] font-bold text-white group-hover:text-[#F0C75E]">
            My Orders
          </h2>
          <p className="mt-[4px] text-[13px] text-slate-400">
            View order numbers, price details, and real-time service status.
          </p>
        </a>

        <a
          href="/favorites"
          className="group rounded-[10px] border border-white/10 bg-[#111827]/75 p-[20px] transition-colors hover:border-[#F0C75E]/50"
        >
          <Heart className="h-[22px] w-[22px] text-[#F0C75E]" />
          <h2 className="mt-[12px] text-[17px] font-bold text-white group-hover:text-[#F0C75E]">
            Favorites ({favorites.length})
          </h2>
          <p className="mt-[4px] text-[13px] text-slate-400">
            Quick access to the raids, mounts, and services you saved.
          </p>
        </a>

        <a
          href="/cart"
          className="group rounded-[10px] border border-white/10 bg-[#111827]/75 p-[20px] transition-colors hover:border-[#F0C75E]/50"
        >
          <ShoppingCart className="h-[22px] w-[22px] text-[#4EB80D]" />
          <h2 className="mt-[12px] text-[17px] font-bold text-white group-hover:text-[#F0C75E]">
            Cart ({totalCount})
          </h2>
          <p className="mt-[4px] text-[13px] text-slate-400">
            Review selected tiers and add-ons or proceed to checkout.
          </p>
        </a>

        {staff && (
          <a
            href="/staff/orders"
            className="group rounded-[10px] border border-[#F0C75E]/35 bg-[#F0C75E]/[0.07] p-[20px] transition-colors hover:border-[#F0C75E]"
          >
            <ShieldCheck className="h-[22px] w-[22px] text-[#F0C75E]" />
            <h2 className="mt-[12px] text-[17px] font-bold text-[#F0C75E]">Staff Orders Console</h2>
            <p className="mt-[4px] text-[13px] text-slate-300">
              View all customer orders, update status, and confirm custom quote prices.
            </p>
          </a>
        )}

        {admin && (
          <a
            href="/staff/users"
            className="group rounded-[10px] border border-indigo-400/35 bg-indigo-500/10 p-[20px] transition-colors hover:border-indigo-400"
          >
            <Users className="h-[22px] w-[22px] text-indigo-300" />
            <h2 className="mt-[12px] text-[17px] font-bold text-indigo-200">
              Account Roles (Admin)
            </h2>
            <p className="mt-[4px] text-[13px] text-slate-300">
              Admin only: view registered users and assign support / admin roles.
            </p>
          </a>
        )}
      </div>

      {/* 个人资料编辑 */}
      <form
        onSubmit={handleSave}
        className="mt-[28px] rounded-[12px] border border-white/10 bg-[#111827]/75 p-[24px]"
      >
        <h2 className="text-[18px] font-bold text-white">Profile Details</h2>
        <p className="mt-[4px] text-[13px] text-slate-400">
          Your contact handle will auto-fill when submitting a reservation.
        </p>

        <div className="mt-[18px] grid gap-[16px] sm:grid-cols-2">
          <div>
            <label
              htmlFor="account-name"
              className="mb-[5px] block text-[12px] font-semibold text-slate-300"
            >
              Display Name
            </label>
            <input
              id="account-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none focus:border-[#F0C75E]/70"
            />
          </div>

          <div>
            <label
              htmlFor="account-contact"
              className="mb-[5px] block text-[12px] font-semibold text-slate-300"
            >
              Contact Handle
            </label>
            <input
              id="account-contact"
              type="text"
              value={discordUsername}
              onChange={(e) => setDiscordUsername(e.target.value)}
              placeholder="e.g. sable.plays"
              className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none focus:border-[#F0C75E]/70"
            />
          </div>
        </div>

        <div className="mt-[18px] flex flex-wrap items-center gap-[12px]">
          <button
            type="submit"
            disabled={saving}
            className="cursor-pointer rounded-full bg-[#D9A33A] px-[22px] py-[9px] text-[13px] font-bold text-[#181104] transition-colors hover:bg-[#F0C75E] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Profile"}
          </button>
          {savedMsg && (
            <span className="inline-flex items-center gap-[5px] text-[13px] font-semibold text-[#7AE835]">
              <Check className="h-[15px] w-[15px]" />
              {savedMsg}
            </span>
          )}
          {errMsg && <span className="text-[13px] text-rose-400">{errMsg}</span>}
        </div>
      </form>
    </div>
  );
}
