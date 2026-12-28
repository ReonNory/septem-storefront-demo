import { map } from "nanostores";
import type { UserRole } from "./config";
import {
  isAdminRole as demoIsAdmin,
  isStaffRole as demoIsStaff,
  storageError,
  type DemoState,
  demoIdentities,
  loadDemoDb,
  loadExceptionScenariosDb,
  resetDemoDb,
  saveDemoDb,
  uuid,
  type DemoProfile,
} from "./demoDb";
import { activateCart, dismissCartMergeNotice, initGuestCart } from "./cartStore";
import { clearFavoritesState, loadFavorites } from "./favoritesStore";

export type UserProfile = DemoProfile;

export interface DemoUser {
  id: string;
  email: string;
  user_metadata?: { display_name?: string };
  created_at: string;
}

export interface AuthState {
  initialized: boolean;
  loading: boolean;
  user: DemoUser | null;
  profile: UserProfile | null;
}

export const $auth = map<AuthState>({
  initialized: false,
  loading: true,
  user: null,
  profile: null,
});

export const CHECKOUT_DRAFT_KEY = "septem.demo.checkout.v1";

export function clearCheckoutDraft() {
  try {
    sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function isStaffRole(role?: UserRole | null): boolean {
  return demoIsStaff(role);
}

export function isAdminRole(role?: UserRole | null): boolean {
  return demoIsAdmin(role);
}

let initPromise: Promise<void> | null = null;

function toUser(profile: DemoProfile): DemoUser {
  return {
    id: profile.id,
    email: profile.email,
    user_metadata: { display_name: profile.display_name },
    created_at: profile.created_at,
  };
}

async function applyProfile(
  profile: DemoProfile | null,
  db: DemoState,
  switching = false,
): Promise<boolean> {
  if (!profile) {
    clearCheckoutDraft();
    clearFavoritesState();
    initGuestCart();
    $auth.set({ initialized: true, loading: false, user: null, profile: null });
    return true;
  }
  if (!activateCart(db, profile.id, switching)) {
    if (switching) return false;
    // A legacy guest cart may be too large or storage may be blocked on first load.
    // Keep the existing account usable without consuming any guest items.
    activateCart({ ...loadDemoDb(), guestCart: [] }, profile.id, false);
  }
  await loadFavorites(profile.id);
  $auth.set({
    initialized: true,
    loading: false,
    user: toUser(profile),
    profile,
  });
  return true;
}

export function initAuth(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = loadDemoDb();
    const active = db.activeUserId
      ? (db.profiles.find((p) => p.id === db.activeUserId) ?? null)
      : null;
    await applyProfile(active, db);
  })();

  return initPromise;
}

export async function switchDemoRole(
  role: "guest" | "customer" | "support" | "admin",
): Promise<boolean> {
  const db = loadDemoDb();
  if (role === "guest") {
    db.activeUserId = null;
    if (!saveDemoDb(db)) return false;
    await applyProfile(null, db);
    return true;
  }
  const target =
    db.profiles.find((p) => p.id === demoIdentities[role] && p.role === role) ??
    db.profiles.find((p) => p.role === role);
  if (!target) return false;
  return applyProfile(target, db, true);
}

export async function resetAllDemoData(): Promise<boolean> {
  const seed = resetDemoDb();
  if (!seed) return false;
  dismissCartMergeNotice();
  clearCheckoutDraft();
  const active = seed.activeUserId
    ? (seed.profiles.find((p) => p.id === seed.activeUserId) ?? null)
    : null;
  await applyProfile(active, seed);
  return true;
}

export async function loadExceptionScenarios(): Promise<boolean> {
  const currentUserId = $auth.get().user?.id ?? null;
  const scenarios = loadExceptionScenariosDb(currentUserId);
  if (!scenarios) return false;
  dismissCartMergeNotice();
  clearCheckoutDraft();
  const active = scenarios.activeUserId
    ? (scenarios.profiles.find((p) => p.id === scenarios.activeUserId) ?? null)
    : null;
  await applyProfile(active, scenarios);
  return true;
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  const normalized = email.trim().toLowerCase();
  const db = loadDemoDb();
  const profile = db.profiles.find((p) => p.email.toLowerCase() === normalized);
  if (!profile) {
    return {
      ok: false,
      error:
        "Demo account not found. Try player@septem.example / demo1234 or use the Demo switcher below.",
    };
  }
  const expected = db.passwords[normalized];
  if (expected && password !== expected) {
    return { ok: false, error: "Incorrect password (seeded accounts use: demo1234)." };
  }
  if (!(await applyProfile(profile, db, true))) return { ok: false, error: storageError() };
  return { ok: true };
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<{ ok: boolean; needsEmailConfirm?: boolean; rateLimited?: boolean; error?: string }> {
  const normalized = email.trim().toLowerCase();
  const db = loadDemoDb();
  if (db.profiles.some((p) => p.email.toLowerCase() === normalized)) {
    return { ok: false, error: "An account with this email already exists in the demo database." };
  }
  const profile: DemoProfile = {
    id: uuid(),
    email: normalized,
    display_name: displayName.trim() || normalized.split("@")[0],
    role: "customer",
    discord_id: null,
    discord_username: "",
    avatar_url: "",
    created_at: new Date().toISOString(),
  };
  db.profiles.unshift(profile);
  db.passwords[normalized] = password;
  if (!(await applyProfile(profile, db, true))) return { ok: false, error: storageError() };
  return { ok: true, needsEmailConfirm: false };
}

export async function signInWithDiscord(_next: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  return {
    ok: false,
    error: "OAuth is disabled in the static portfolio demo. Use the role switcher!",
  };
}

export async function signOut(): Promise<void> {
  await switchDemoRole("guest");
}

export async function updateMyProfile(patch: {
  display_name?: string;
  discord_username?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const state = $auth.get();
  if (!state.user) return { ok: false, error: "Not signed in." };

  const db = loadDemoDb();
  const userId = state.user.id;
  const idx = db.profiles.findIndex((p) => p.id === userId);
  if (idx < 0) return { ok: false, error: "Profile not found." };

  const updated: DemoProfile = {
    ...db.profiles[idx],
    ...(patch.display_name !== undefined ? { display_name: patch.display_name.trim() } : {}),
    ...(patch.discord_username !== undefined
      ? { discord_username: patch.discord_username.trim() }
      : {}),
  };
  db.profiles[idx] = updated;
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };
  $auth.setKey("profile", updated);
  return { ok: true };
}
