import { useHydrated } from "./useHydrated";
import { useStore } from "@nanostores/react";
import { Heart, Trash2, ArrowRight } from "lucide-react";
import { $auth } from "@/lib/authStore";
import { $favorites, $favoritesLoading, toggleFavorite } from "@/lib/favoritesStore";
import { formatMoney } from "@/lib/config";
import SetupBanner from "./SetupBanner";

export interface CatalogSummaryItem {
  id: number;
  name: string;
  image: string;
  price: number | null;
  guide?: boolean;
  tag: string;
  category: string[];
}

interface Props {
  catalog: CatalogSummaryItem[];
}

export default function FavoritesView({ catalog }: Props) {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const favoriteIds = useStore($favorites);
  const loading = useStore($favoritesLoading);

  if (!hydrated || !auth.initialized) {
    return (
      <div className="mx-auto max-w-[1100px] px-[24px] py-[40px] text-slate-400">
        Loading favorites...
      </div>
    );
  }

  if (!auth.user) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/75 p-[32px] text-center">
          <Heart className="mx-auto h-[34px] w-[34px] text-[#F0C75E]" />
          <h1 className="mt-[14px] text-[26px] font-extrabold text-white">
            Sign in to view Favorites
          </h1>
          <p className="mt-[8px] text-[14px] text-slate-400">
            Save your favorite raid coaching tracks, ranked workshops, and progression labs to your
            account.
          </p>
          <div className="mt-[22px] flex flex-wrap justify-center gap-[12px]">
            <a
              href="/login?next=/favorites"
              className="rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
            >
              Sign In
            </a>
            <a
              href="/services"
              className="rounded-full border border-white/20 px-[24px] py-[10px] text-[14px] font-bold text-white hover:border-[#F0C75E]/60 hover:text-[#F0C75E]"
            >
              Browse Services
            </a>
          </div>
        </div>
      </div>
    );
  }

  const byId = new Map(catalog.map((p) => [p.id, p]));
  const items = favoriteIds
    .map((id) => byId.get(id))
    .filter((x): x is CatalogSummaryItem => Boolean(x));

  return (
    <div className="mx-auto max-w-[1100px] px-[24px] py-[34px]">
      <div className="flex flex-wrap items-end justify-between gap-[12px]">
        <div>
          <h1 className="text-[30px] font-extrabold text-white">Favorites</h1>
          <p className="mt-[4px] text-[13px] text-slate-400">
            {items.length} saved {items.length === 1 ? "service" : "services"}
          </p>
        </div>
        <a
          href="/services"
          className="inline-flex items-center gap-[6px] text-[13px] font-bold text-[#F0C75E] hover:underline"
        >
          Explore all services <ArrowRight className="h-[14px] w-[14px]" />
        </a>
      </div>

      {loading ? (
        <p className="mt-[28px] text-[14px] text-slate-400">Syncing favorites...</p>
      ) : items.length === 0 ? (
        <div className="mt-[28px] rounded-[12px] border border-white/10 bg-[#111827]/70 p-[38px] text-center">
          <Heart className="mx-auto h-[32px] w-[32px] text-slate-500" />
          <p className="mt-[12px] text-[16px] font-bold text-white">No favorites yet</p>
          <p className="mt-[6px] text-[13px] text-slate-400">
            Click the Favorite button on any service page to save it here.
          </p>
          <a
            href="/categories"
            className="mt-[18px] inline-block rounded-full bg-[#D9A33A] px-[22px] py-[10px] text-[13px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Browse Categories
          </a>
        </div>
      ) : (
        <div className="mt-[24px] grid gap-[16px] sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col overflow-hidden rounded-[10px] border border-white/10 bg-[#111827]/80"
            >
              <a
                href={`/products/${item.id}`}
                className="relative block h-[180px] w-full overflow-hidden bg-black/40"
              >
                <img
                  src={item.image}
                  alt={item.name}
                  className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
                  loading="lazy"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111827] via-transparent to-transparent" />
              </a>

              <div className="flex flex-1 flex-col justify-between p-[16px]">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {item.category[0] || "Service"}
                  </p>
                  <a
                    href={`/products/${item.id}`}
                    className="mt-[4px] block text-[17px] font-bold text-white hover:text-[#F0C75E]"
                  >
                    {item.name}
                  </a>
                </div>

                <div className="mt-[14px] flex items-center justify-between border-t border-white/10 pt-[12px]">
                  <span className="text-[14px] font-bold text-[#F0C75E]">
                    {item.guide
                      ? "Compare raids"
                      : item.price === null
                        ? "Request a quote"
                        : `From ${formatMoney(item.price)}`}
                  </span>
                  <div className="flex items-center gap-[8px]">
                    <a
                      href={`/products/${item.id}`}
                      className="rounded-full bg-[#D9A33A] px-[13px] py-[5px] text-[12px] font-bold text-[#181104] hover:bg-[#F0C75E]"
                    >
                      Configure
                    </a>
                    <button
                      type="button"
                      onClick={() => void toggleFavorite(item.id)}
                      className="flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-full border border-white/15 text-slate-400 hover:border-rose-400/60 hover:text-rose-300"
                      title="Remove from favorites"
                    >
                      <Trash2 className="h-[14px] w-[14px]" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
