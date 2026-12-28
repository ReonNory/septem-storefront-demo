import { storageError } from "./demoDb";
import { atom } from "nanostores";
import { loadDemoDb, saveDemoDb } from "./demoDb";

export const $favorites = atom<number[]>([]);
export const $favoritesLoading = atom<boolean>(false);

let activeUserId: string | null = null;

export function clearFavoritesState() {
  activeUserId = null;
  $favorites.set([]);
}

export async function loadFavorites(userId: string) {
  activeUserId = userId;
  $favoritesLoading.set(true);
  try {
    const db = loadDemoDb();
    $favorites.set(db.favorites[userId] ?? []);
  } finally {
    $favoritesLoading.set(false);
  }
}

export async function toggleFavorite(
  productId: number,
): Promise<{
  ok: boolean;
  requiresAuth?: boolean;
  isFavorite?: boolean;
  error?: string;
}> {
  if (!activeUserId) return { ok: false, requiresAuth: true };

  const db = loadDemoDb();
  const current = db.favorites[activeUserId] ?? [];
  const exists = current.includes(productId);
  const next = exists ? current.filter((id) => id !== productId) : [productId, ...current];

  db.favorites[activeUserId] = next;
  if (!saveDemoDb(db)) return { ok: false, error: storageError() };
  $favorites.set(next);
  return { ok: true, isFavorite: !exists };
}
