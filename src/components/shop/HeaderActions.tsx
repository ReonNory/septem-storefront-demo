import { useEffect } from "react";
import { useHydrated } from "./useHydrated";
import { useStore } from "@nanostores/react";
import { Heart, ShoppingCart, User, ShieldCheck, LogIn } from "lucide-react";
import { $auth, initAuth, isStaffRole } from "@/lib/authStore";
import { $cart, $cartToast, getCartSummary } from "@/lib/cartStore";
import { $favorites } from "@/lib/favoritesStore";
import { DISCORD_INVITE_URL } from "@/lib/config";
import SiteSearch from "./SiteSearch";

interface Props {
  discordLogoSrc: string;
}

export default function HeaderActions({ discordLogoSrc }: Props) {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const cart = useStore($cart);
  const favorites = useStore($favorites);
  const toast = useStore($cartToast);

  useEffect(() => {
    void initAuth();
  }, []);

  const { totalCount } = getCartSummary(cart);
  const isLoggedIn = hydrated && Boolean(auth.user);
  const isStaff = hydrated && isStaffRole(auth.profile?.role);
  const displayName =
    auth.profile?.display_name || auth.user?.email?.split("@")[0] || "Account";

  return (
    <>
      <div className="mr-[8px] flex shrink-0 items-center gap-[8px] sm:gap-[10px] md:mr-[24px]">
        <SiteSearch />

        {isStaff && (
          <a
            href="/staff/orders"
            className="inline-flex h-[38px] items-center justify-center gap-[5px] rounded-full border border-[#F0C75E]/40 bg-[#F0C75E]/10 px-[10px] text-[12px] font-bold text-[#F0C75E] transition-colors hover:bg-[#F0C75E]/20 sm:h-auto sm:px-[11px] sm:py-[6px]"
            aria-label="Staff Order Portal"
            title="Staff Order Portal"
          >
            <ShieldCheck className="h-[15px] w-[15px]" />
            <span className="hidden sm:inline">Staff</span>
          </a>
        )}

        <a
          href="/favorites"
          className="relative hidden h-[36px] w-[36px] items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-[#F0C75E]/45 hover:text-[#F0C75E] sm:flex"
          aria-label="Favorites"
          title="Favorites"
        >
          <Heart className="h-[17px] w-[17px]" />
          {isLoggedIn && favorites.length > 0 && (
            <span className="absolute -right-[4px] -top-[4px] flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#D9A33A] px-[4px] text-[10px] font-extrabold text-[#140e04]">
              {favorites.length > 99 ? "99+" : favorites.length}
            </span>
          )}
        </a>

        <a
          href="/cart"
          className="relative flex h-[38px] w-[38px] items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-[#F0C75E]/45 hover:text-[#F0C75E] sm:h-[36px] sm:w-[36px]"
          aria-label="Shopping Cart"
          title="Cart"
        >
          <ShoppingCart className="h-[17px] w-[17px]" />
          {hydrated && totalCount > 0 && (
            <span className="absolute -right-[4px] -top-[4px] flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#4EB80D] px-[4px] text-[10px] font-extrabold text-white">
              {totalCount > 99 ? "99+" : totalCount}
            </span>
          )}
        </a>

        {!hydrated || !auth.initialized ? (
          <div
            role="status"
            className="flex h-[38px] w-[38px] items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.05] text-slate-300 sm:h-[36px] sm:w-[78px]"
          >
            <User aria-hidden="true" className="h-[15px] w-[15px]" />
            <span className="hidden h-2 w-7 rounded bg-slate-500 motion-safe:animate-pulse sm:block" />
            <span className="sr-only">Loading account</span>
          </div>
        ) : isLoggedIn ? (
          <a
            href="/account"
            aria-label="My Account & Orders"
            className="flex h-[38px] w-[38px] items-center justify-center gap-[6px] rounded-full border border-white/15 bg-white/[0.05] text-[12px] font-bold text-slate-100 transition-colors hover:border-[#F0C75E]/50 hover:text-[#F0C75E] sm:h-[36px] sm:w-auto sm:px-[11px] md:px-[13px] md:text-[13px]"
            title="My Account & Orders"
          >
            <User className="h-[16px] w-[16px] shrink-0 text-[#F0C75E] sm:h-[15px] sm:w-[15px]" />
            <span className="hidden max-w-[110px] truncate sm:inline">
              {displayName}
            </span>
          </a>
        ) : (
          <a
            href="/login"
            aria-label="Sign In"
            title="Sign In"
            className="flex h-[38px] w-[38px] items-center justify-center gap-[6px] rounded-full border border-white/15 bg-white/[0.05] text-[12px] font-bold text-slate-100 transition-colors hover:border-[#F0C75E]/50 hover:text-[#F0C75E] sm:h-[36px] sm:w-auto sm:px-[11px] md:px-[14px] md:text-[13px]"
          >
            <LogIn className="h-[16px] w-[16px] shrink-0 sm:h-[15px] sm:w-[15px]" />
            <span className="hidden sm:inline">Sign In</span>
          </a>
        )}

        <a
          href={DISCORD_INVITE_URL}
          
          className="hidden h-[36px] items-center gap-[6px] rounded-full bg-[#5865F2] px-[10px] text-[12px] font-bold tracking-wide text-white shadow-[0_0_16px_rgba(88,101,242,0.4)] transition-all duration-200 hover:bg-[#4752C4] hover:shadow-[0_0_24px_rgba(88,101,242,0.65)] sm:flex md:px-[14px] md:text-[13px]"
          title="Open Staff Console"
        >
          <img
            src={discordLogoSrc}
            alt=""
            className="h-[16px] w-[16px] brightness-0 invert md:h-[18px] md:w-[18px]"
          />
          <span className="hidden lg:inline">Discord</span>
        </a>
      </div>

      {hydrated && toast && (
        <div
          role="status"
          className="fixed bottom-[16px] left-[16px] right-[16px] z-[300] flex items-center justify-between gap-[10px] rounded-[8px] border border-[#F0C75E]/40 bg-[#111827]/95 px-[14px] py-[11px] text-[13px] font-semibold text-white shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-md sm:bottom-[22px] sm:left-auto sm:right-[22px] sm:justify-start sm:px-[16px]"
        >
          <div className="flex min-w-0 items-center gap-[8px]">
            <span className="h-[8px] w-[8px] shrink-0 rounded-full bg-[#4EB80D]" />
            <span className="truncate">{toast}</span>
          </div>
          <a
            href="/cart"
            className="ml-[6px] shrink-0 text-[12px] font-bold text-[#F0C75E] underline hover:text-white"
          >
            View Cart
          </a>
        </div>
      )}
    </>
  );
}
