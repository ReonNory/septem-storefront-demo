import { useState } from "react";
import { useHydrated } from "./useHydrated";
import { useStore } from "@nanostores/react";
import { Heart } from "lucide-react";
import { $auth } from "@/lib/authStore";
import { $favorites, toggleFavorite } from "@/lib/favoritesStore";

interface Props {
  productId: number;
}

export default function ProductFavoriteButton({ productId }: Props) {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const favorites = useStore($favorites);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  const ready = hydrated && auth.initialized;
  const isFav = ready && Boolean(auth.user) && favorites.includes(productId);

  const handleClick = async () => {
    if (busy) return;
    if (!auth.user) {
      const next = encodeURIComponent(window.location.pathname);
      window.location.href = `/login?next=${next}`;
      return;
    }

    setBusy(true);
    setHint(null);
    const res = await toggleFavorite(productId);
    setBusy(false);

    if (!res.ok) {
      setHint(res.error || "Failed to update favorite.");
    }
  };

  return (
    <div className="inline-flex flex-col items-start gap-[4px]">
      <button
        type="button"
        onClick={handleClick}
        disabled={!ready || busy}
        aria-busy={!ready || busy}
        className={`inline-flex cursor-pointer items-center gap-[7px] rounded-full border px-[14px] py-[7px] text-[12px] font-bold transition-colors ${
          isFav
            ? "border-[#F0C75E]/70 bg-[#F0C75E]/15 text-[#F0C75E]"
            : "border-white/25 bg-white/[0.06] text-white hover:border-[#F0C75E]/60 hover:text-[#F0C75E]"
        }`}
        title={
          !ready
            ? "Save to favorites"
            : auth.user
              ? isFav
                ? "Remove from favorites"
                : "Save to favorites"
              : "Sign in to save to favorites"
        }
      >
        <Heart className={`h-[14px] w-[14px] ${isFav ? "fill-current" : ""}`} />
        <span className="min-w-[48px]">{isFav ? "Saved" : "Favorite"}</span>
      </button>
      {hint && <span className="text-[11px] text-rose-400">{hint}</span>}
    </div>
  );
}
