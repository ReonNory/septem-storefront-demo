import { useState, useEffect, useRef, type FormEvent } from "react";
import { useHydrated } from "./useHydrated";
import { useStore } from "@nanostores/react";
import { $auth, signInWithEmail, signUpWithEmail, signInWithDiscord } from "@/lib/authStore";
import { isDiscordOAuthEnabled, isSupabaseConfigured } from "@/lib/supabase";
import SetupBanner from "./SetupBanner";

interface Props {
  mode: "login" | "register";
  discordLogoSrc: string;
}

function getSafeNext(): string {
  if (typeof window === "undefined") return "/account";
  const params = new URLSearchParams(window.location.search);
  const next = params.get("next") || "/account";
  if (!next.startsWith("/") || next.startsWith("//")) return "/account";
  try {
    const url = new URL(next, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname.startsWith("//")) return "/account";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/account";
  }
}

export default function AuthForm({ mode, discordLogoSrc }: Props) {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  // The auth listener and the form can both finish the same sign-in.
  const redirecting = useRef(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const registering = useRef(false);
  const [cooldown, setCooldown] = useState(0);
  const waiting = cooldown > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setCooldown((left) => Math.max(0, left - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  useEffect(() => {
    // An expired token can leave a cached user until the next refresh.
    if (mode === "login" && new URLSearchParams(window.location.search).get("reauth") === "1")
      return;
    if (auth.initialized && auth.user && !redirecting.current) {
      redirecting.current = true;
      window.location.href = getSafeNext();
    }
  }, [auth.initialized, auth.user, mode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || registering.current || waiting) return;
    setError(null);
    setSuccessMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Please enter your email address.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    if (mode === "register") {
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setSubmitting(true);
    if (mode === "login") {
      const res = await signInWithEmail(email, password);
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error || "Sign in failed.");
        return;
      }
      if (redirecting.current) return;
      redirecting.current = true;
      window.location.href = getSafeNext();
      return;
    }

    registering.current = true;
    let res: Awaited<ReturnType<typeof signUpWithEmail>>;
    try {
      res = await signUpWithEmail(email, password, displayName);
    } catch {
      setError("We couldn’t confirm sign-up. Check your inbox and connection before trying again.");
      return;
    } finally {
      registering.current = false;
      setSubmitting(false);
    }
    if (res.rateLimited || res.needsEmailConfirm) setCooldown(60);
    if (!res.ok) {
      setError(res.error || "Registration failed.");
      return;
    }
    if (res.needsEmailConfirm) {
      setSuccessMsg(
        "Account created! Please check your email inbox to confirm your address, then sign in.",
      );
      return;
    }
    if (redirecting.current) return;
    redirecting.current = true;
    window.location.href = getSafeNext();
  };

  const handleDiscord = async () => {
    setError(null);
    const res = await signInWithDiscord(getSafeNext());
    if (!res.ok && res.error) {
      setError(res.error);
    }
  };

  const nextQuery = hydrated && window.location.search ? window.location.search : "";

  return (
    <div className="mx-auto w-full max-w-[460px] px-[20px] py-[44px]">
      <div className="mb-[20px]">
        <SetupBanner />
      </div>

      <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[28px] shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
        <span className="inline-block rounded-full border border-[#D9A33A]/50 bg-[#D9A33A]/10 px-[10px] py-[3px] text-[10px] font-bold uppercase tracking-[0.2em] text-[#F0C75E]">
          Septem Account
        </span>

        <h1 className="mt-[12px] text-[26px] font-extrabold text-white">
          {mode === "login" ? "Sign In" : "Create Account"}
        </h1>
        <p className="mt-[6px] text-[13px] text-slate-400">
          {mode === "login"
            ? "Sign in to sync your cart, save favorites, and track your service orders."
            : "Use a fictional email and a throwaway password. Both are stored as plain text in this browser."}
        </p>

        {/* Discord OAuth 启用时显示在顶部；未启用时降级为表单底部轻量提示 */}
        {isDiscordOAuthEnabled && (
          <>
            <div className="mt-[22px]">
              <button
                type="button"
                onClick={handleDiscord}
                disabled={!isSupabaseConfigured}
                className={`flex w-full items-center justify-center gap-[9px] rounded-[8px] px-[16px] py-[11px] text-[14px] font-bold text-white transition-colors ${
                  isSupabaseConfigured
                    ? "cursor-pointer bg-[#5865F2] hover:bg-[#4752C4]"
                    : "cursor-not-allowed border border-[#5865F2]/35 bg-[#5865F2]/20 text-slate-300"
                }`}
              >
                <img
                  src={discordLogoSrc}
                  alt=""
                  className="h-[18px] w-[18px] brightness-0 invert"
                />
                <span>Continue with Discord</span>
              </button>
            </div>

            <div className="my-[20px] flex items-center gap-[12px]">
              <div className="h-[1px] flex-1 bg-white/10" />
              <span className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                or email
              </span>
              <div className="h-[1px] flex-1 bg-white/10" />
            </div>
          </>
        )}

        <form
          noValidate
          onSubmit={handleSubmit}
          className={`space-y-[14px] ${isDiscordOAuthEnabled ? "" : "mt-[22px]"}`}
        >
          {mode === "register" && (
            <div>
              <label
                htmlFor="displayName"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Display Name
              </label>
              <input
                id="displayName"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Warrior of Light"
                className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none transition-colors focus:border-[#F0C75E]/70"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="email"
              className="mb-[5px] block text-[12px] font-semibold text-slate-300"
            >
              Email Address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none transition-colors focus:border-[#F0C75E]/70"
            />
          </div>

          <div>
            <div className="mb-[5px] flex items-center justify-between gap-[8px]">
              <label htmlFor="password" className="block text-[12px] font-semibold text-slate-300">
                Password
              </label>
              {mode === "login" && (
                <a
                  href="/reset-password/"
                  className="text-[12px] font-semibold text-[#F0C75E] hover:underline"
                >
                  Forgot password?
                </a>
              )}
            </div>
            <input
              id="password"
              type="password"
              required
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "At least 6 characters" : "Enter password"}
              className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none transition-colors focus:border-[#F0C75E]/70"
            />
          </div>

          {mode === "register" && (
            <div>
              <label
                htmlFor="confirmPassword"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Confirm Password
              </label>
              <input
                id="confirmPassword"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none transition-colors focus:border-[#F0C75E]/70"
              />
            </div>
          )}

          {error && (
            <div className="rounded-[7px] border border-rose-400/35 bg-rose-500/10 px-[12px] py-[9px] text-[13px] text-rose-200">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="rounded-[7px] border border-[#4EB80D]/40 bg-[#4EB80D]/15 px-[12px] py-[9px] text-[13px] text-[#9BF063]">
              {successMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || waiting || !isSupabaseConfigured}
            className="w-full cursor-pointer rounded-full bg-[#D9A33A] py-[12px] text-[14px] font-extrabold text-[#181104] transition-colors hover:bg-[#F0C75E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {waiting
              ? `Try again in ${cooldown}s`
              : submitting
                ? "Please wait..."
                : mode === "login"
                  ? "Sign In"
                  : "Create Account"}
          </button>
        </form>

        <p className="mt-[20px] text-center text-[13px] text-slate-400">
          {mode === "login" ? (
            <>
              New to Septem?{" "}
              <a
                href={`/register${nextQuery}`}
                className="font-bold text-[#F0C75E] hover:underline"
              >
                Create an account
              </a>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <a href={`/login${nextQuery}`} className="font-bold text-[#F0C75E] hover:underline">
                Sign in
              </a>
            </>
          )}
        </p>
        {!isDiscordOAuthEnabled && (
          <p className="mt-[14px] text-center text-[12px] text-slate-400">
            Static demo: try <code className="text-[#F0C75E]">player@septem.example</code> /{" "}
            <code className="text-[#F0C75E]">demo1234</code>, or click the{" "}
            <strong className="text-[#F0C75E]">DEMO</strong> button to switch roles.
          </p>
        )}
      </div>
    </div>
  );
}
