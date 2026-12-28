import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, X, ArrowUpRight, FolderOpen } from "lucide-react";
import { formatMoney } from "@/lib/config";

interface SearchProduct {
  id: number;
  name: string;
  category: string[];
  highlights: string[];
  aliases?: string[];
  price: number | null;
  guide?: boolean;
  href: string;
  external: boolean;
  image: string;
}

interface SearchCategory {
  slug: string;
  title: string;
  kind: "group" | "item";
  count: number;
  href: string;
  external: boolean;
}

interface SearchIndex {
  products: SearchProduct[];
  categories: SearchCategory[];
}

const QUICK_TAGS = ["Apex", "VOD", "Relic", "Zones", "Blueprint", "Quote", "Bundle", "Solo"];

let cachedIndex: SearchIndex | null = null;
let inflightIndex: Promise<SearchIndex> | null = null;

async function loadSearchIndex(): Promise<SearchIndex> {
  if (cachedIndex) return cachedIndex;
  if (!inflightIndex) {
    inflightIndex = fetch("/search-index.json")
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load search index");
        return res.json() as Promise<SearchIndex>;
      })
      .then((data) => {
        cachedIndex = data;
        return data;
      })
      .finally(() => {
        inflightIndex = null;
      });
  }
  return inflightIndex;
}

export default function SiteSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQueryText] = useState("");
  const [index, setIndex] = useState<SearchIndex | null>(cachedIndex);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function setQuery(value: string) {
    setQueryText(value);
    setActiveIdx(0);
  }

  const fetchIndex = useCallback(() => {
    setFailed(false);
    setLoading(true);
    loadSearchIndex()
      .then(setIndex)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (open && !index) fetchIndex();
  }, [open, index, fetchIndex]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    setActiveIdx(0);
    document.body.style.overflow = "hidden";
    const dialog = dialogRef.current;
    dialog?.showModal();
    inputRef.current?.focus();

    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [open]);

  const { matchedCategories, matchedProducts } = useMemo(() => {
    if (!index) return { matchedCategories: [], matchedProducts: [] };
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    if (tokens.length === 0) {
      return {
        matchedCategories: index.categories.filter((c) => c.kind === "group").slice(0, 6),
        matchedProducts: [],
      };
    }

    const cats = index.categories
      .filter((c) => {
        const hay = `${c.title} ${c.slug}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 4);

    const scored = index.products
      .map((p) => {
        const nameLower = p.name.toLowerCase();
        const catLower = p.category.join(" ").toLowerCase();
        const hlLower = p.highlights.join(" ").toLowerCase();
        const combined = `${nameLower} ${catLower} ${hlLower}`;
        if (!tokens.every((t) => combined.includes(t) || p.aliases?.includes(t))) return null;

        let score = tokens.some((t) => p.aliases?.includes(t)) ? 120 : 1;
        if (nameLower === query.trim().toLowerCase()) score += 100;
        else if (nameLower.startsWith(tokens[0])) score += 40;
        else if (tokens.every((t) => nameLower.includes(t))) score += 25;
        else if (tokens.every((t) => catLower.includes(t))) score += 12;

        return { p, score };
      })
      .filter((x): x is { p: SearchProduct; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((x) => x.p);

    return { matchedCategories: cats, matchedProducts: scored };
  }, [index, query]);

  const flatLinks = useMemo(
    () => [
      ...matchedCategories.map((c) => ({ href: c.href, external: c.external })),
      ...matchedProducts.map((p) => ({ href: p.href, external: p.external })),
    ],
    [matchedCategories, matchedProducts],
  );

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatLinks.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((prev) => (prev + 1) % flatLinks.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((prev) => (prev - 1 + flatLinks.length) % flatLinks.length);
    } else if (e.key === "Enter") {
      const target = flatLinks[activeIdx];
      if (!target) return;
      e.preventDefault();
      setOpen(false);
      if (target.external) {
        window.open(target.href, "_blank", "noopener,noreferrer");
      } else {
        window.location.href = target.href;
      }
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-[38px] w-[38px] cursor-pointer items-center justify-center gap-[8px] rounded-full border border-white/15 bg-white/[0.04] text-[12px] font-semibold text-slate-300 transition-colors hover:border-[#F0C75E]/50 hover:text-white sm:h-[36px] sm:w-auto sm:px-[10px] md:px-[14px]"
        aria-label="Search services"
        title="Search services (Ctrl+K)"
      >
        <Search className="h-[15px] w-[15px] shrink-0 text-[#F0C75E]" />
        <span className="hidden md:inline">Search services...</span>
        <kbd className="hidden rounded border border-white/15 bg-black/30 px-[5px] py-[1px] text-[10px] font-bold text-slate-400 xl:inline">
          Ctrl K
        </kbd>
      </button>

      {open &&
        createPortal(
          <dialog
            ref={dialogRef}
            onCancel={() => setOpen(false)}
            aria-label="Search services"
            className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none border-0 text-inherit backdrop:bg-transparent open:flex items-start justify-center bg-black/75 px-[14px] pt-[48px] backdrop-blur-sm sm:pt-[96px]"
          >
            <button
              type="button"
              tabIndex={-1}
              aria-label="Dismiss search"
              className="absolute inset-0"
              onClick={() => setOpen(false)}
            />
            <div className="relative w-full max-w-[620px] overflow-hidden rounded-[14px] border border-white/15 bg-[#0f1422] shadow-[0_24px_70px_rgba(0,0,0,0.75)]">
              {/* 搜索输入栏 */}
              <div className="flex items-center gap-[10px] border-b border-white/10 px-[16px] py-[12px]">
                <Search className="h-[18px] w-[18px] shrink-0 text-[#F0C75E]" />
                <input
                  ref={inputRef}
                  aria-label="Search services"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Search raids, mounts, relics, leveling, PvP..."
                  className="min-w-0 flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-slate-500"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      inputRef.current?.focus();
                    }}
                    className="cursor-pointer rounded p-[4px] text-slate-400 hover:bg-white/10 hover:text-white"
                    aria-label="Clear search"
                  >
                    <X className="h-[15px] w-[15px]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close search"
                  className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-white/10 text-[11px] font-semibold text-slate-400 hover:border-white/25 hover:text-white sm:h-auto sm:w-auto sm:px-[8px] sm:py-[3px]"
                >
                  <X className="h-[18px] w-[18px] sm:hidden" />
                  <span className="hidden sm:inline">ESC</span>
                </button>
              </div>

              {/* 快捷标签 */}
              {!query.trim() && (
                <div className="border-b border-white/10 px-[16px] py-[10px]">
                  <p className="mb-[7px] text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                    Popular Searches
                  </p>
                  <div className="flex flex-wrap gap-[6px]">
                    {QUICK_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setQuery(tag);
                          inputRef.current?.focus();
                        }}
                        className="cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-[11px] py-[4px] text-[12px] font-semibold text-slate-300 transition-colors hover:border-[#F0C75E]/50 hover:text-[#F0C75E]"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 搜索结果列表 */}
              <div className="max-h-[min(78vh,640px)] overflow-y-auto overscroll-contain p-[10px]">
                {loading ? (
                  <p className="px-[10px] py-[20px] text-center text-[13px] text-slate-400">
                    Loading catalog...
                  </p>
                ) : failed ? (
                  <p role="alert" className="p-4 text-sm text-slate-200">
                    Couldn’t load the catalog.{" "}
                    <button
                      type="button"
                      className="text-[#F0C75E] underline"
                      onClick={() => {
                        inputRef.current?.focus();
                        fetchIndex();
                      }}
                    >
                      Try again
                    </button>
                  </p>
                ) : (
                  <>
                    {matchedCategories.length > 0 && (
                      <div className="mb-[8px]">
                        <p className="px-[10px] py-[5px] text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                          {query.trim() ? "Categories" : "Browse Categories"}
                        </p>
                        <div className="space-y-[2px]">
                          {matchedCategories.map((c, idx) => {
                            const isActive = idx === activeIdx;
                            return (
                              <a
                                key={c.slug}
                                href={c.href}
                                target={c.external ? "_blank" : undefined}
                                rel={c.external ? "noopener noreferrer" : undefined}
                                onClick={() => setOpen(false)}
                                className={`flex items-center justify-between rounded-[8px] px-[10px] py-[8px] text-[13px] transition-colors ${
                                  isActive
                                    ? "bg-white/10 text-white"
                                    : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                                }`}
                              >
                                <span className="flex items-center gap-[8px] font-semibold">
                                  <FolderOpen className="h-[15px] w-[15px] text-[#F0C75E]" />
                                  {c.title}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {c.external
                                    ? "External Link"
                                    : c.count === 1
                                      ? "1 service"
                                      : c.count > 0
                                        ? `${c.count} services`
                                        : "Open"}
                                </span>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {query.trim() && (
                      <div>
                        <p className="px-[10px] py-[5px] text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">
                          Services ({matchedProducts.length})
                        </p>
                        {matchedProducts.length === 0 && matchedCategories.length === 0 ? (
                          <div className="px-[12px] py-[24px] text-center">
                            <p className="text-[14px] font-semibold text-slate-300">
                              No services matched &ldquo;{query.trim()}&rdquo;
                            </p>
                            <p className="mt-[4px] text-[12px] text-slate-500">
                              Try a boss name, expansion (7.x / 6.x), mount, or browse{" "}
                              <a
                                href="/services"
                                className="text-[#F0C75E] underline"
                                onClick={() => setOpen(false)}
                              >
                                All Boosts
                              </a>
                              .
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-[3px]">
                            {matchedProducts.map((p, pIdx) => {
                              const flatIndex = matchedCategories.length + pIdx;
                              const isActive = flatIndex === activeIdx;
                              return (
                                <a
                                  key={p.id}
                                  href={p.href}
                                  target={p.external ? "_blank" : undefined}
                                  rel={p.external ? "noopener noreferrer" : undefined}
                                  onClick={() => setOpen(false)}
                                  className={`flex items-center gap-[12px] rounded-[8px] px-[10px] py-[8px] transition-colors ${
                                    isActive ? "bg-white/10" : "hover:bg-white/[0.06]"
                                  }`}
                                >
                                  <img
                                    src={p.image}
                                    alt=""
                                    className="h-[42px] w-[42px] shrink-0 rounded-[6px] border border-white/10 object-cover object-top"
                                    loading="lazy"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-[6px]">
                                      <span className="truncate text-[14px] font-bold text-white">
                                        {p.name}
                                      </span>
                                      {p.external && (
                                        <ArrowUpRight className="h-[13px] w-[13px] shrink-0 text-[#9BA5FF]" />
                                      )}
                                    </div>
                                    <p className="truncate text-[11px] text-slate-400">
                                      {p.category.join(" · ")}
                                    </p>
                                  </div>
                                  <span className="shrink-0 text-[13px] font-extrabold text-[#F0C75E]">
                                    {p.guide
                                      ? "Compare raids"
                                      : p.external
                                        ? "External Link"
                                        : p.price === null
                                          ? "Quote"
                                          : `From ${formatMoney(p.price)}`}
                                  </span>
                                </a>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
