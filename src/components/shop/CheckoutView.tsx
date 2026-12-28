import { useRef, useState, useEffect, type FormEvent } from "react";
import { selectionKey } from "@/lib/catalogSelections.mjs";
import { useHydrated } from "./useHydrated";
import { useStore } from "@nanostores/react";
import { ShieldCheck, ArrowLeft, Info, X } from "lucide-react";
import { $auth, CHECKOUT_DRAFT_KEY, clearCheckoutDraft } from "@/lib/authStore";
import {
  $cart,
  type CartItem,
  $cartMergeNotice,
  dismissCartMergeNotice,
  getCartSummary,
  removeCartItem,
} from "@/lib/cartStore";
import {
  createCheckoutRequestId,
  createOrderFromCart,
  type CheckoutRecovery,
} from "@/lib/ordersApi";
import { SERVICE_REGIONS, formatMoney, QUOTE_NOTE_EN, QUOTE_PLACEHOLDER } from "@/lib/config";
import SetupBanner from "./SetupBanner";

function priceLabel(item: CartItem) {
  return item.is_quote ? QUOTE_PLACEHOLDER : formatMoney(item.unit_price);
}

export default function CheckoutView({ selections }: { selections: Set<string> }) {
  const hydrated = useHydrated();
  const auth = useStore($auth);
  const cart = useStore($cart);
  const inFlight = useRef(false);
  const submitAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const [review, setReview] = useState<{
    cart: CartItem[];
    userId: string;
    previous: CartItem[];
    updated: CartItem[];
    accepted: boolean;
  } | null>(null);
  // A price review applies only to this exact checkout, never a later cart.
  const currentReview =
    review && review.cart === cart && review.userId === auth.user?.id ? review : null;
  const items = currentReview?.updated ?? cart;
  const mergeNotice = useStore($cartMergeNotice);
  const { totalCount, subtotal, hasQuoteItems } = getCartSummary(items);

  const [characterName, setCharacterName] = useState("");
  const [dataCenter, setDataCenter] = useState<string>(SERVICE_REGIONS[0]);
  const [worldName, setWorldName] = useState("");
  const [discordUsername, setDiscordUsername] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recovery, setRecovery] = useState<CheckoutRecovery>();
  const [rejected, setRejected] = useState<string[]>([]);
  const [removing, setRemoving] = useState(false);
  const unavailable = items.filter(
    (item) => !selections.has(selectionKey(item)) || rejected.includes(item.item_key),
  );

  const [attempted, setAttempted] = useState(false);
  const missingCharacter = attempted && !characterName.trim();
  const missingDiscord = attempted && !discordUsername.trim();
  const userId = auth.user?.id;
  const [draftOwner, setDraftOwner] = useState<string>();

  useEffect(() => {
    if (userId === draftOwner) return;
    let draft: Record<string, unknown> = {};
    try {
      const saved = JSON.parse(sessionStorage.getItem(CHECKOUT_DRAFT_KEY) || "null");
      if (userId && saved?.userId === userId && saved.expires > Date.now()) draft = saved;
      else clearCheckoutDraft();
    } catch {
      clearCheckoutDraft();
    }
    setCharacterName(typeof draft.characterName === "string" ? draft.characterName : "");
    setWorldName(typeof draft.worldName === "string" ? draft.worldName : "");
    setDiscordUsername(
      typeof draft.discordUsername === "string"
        ? draft.discordUsername
        : (auth.profile?.discord_username ?? ""),
    );
    setCustomerNote(typeof draft.customerNote === "string" ? draft.customerNote : "");
    setDataCenter(SERVICE_REGIONS.find((dc) => dc === draft.dataCenter) ?? SERVICE_REGIONS[0]);
    setReview(null);
    setRejected([]);
    setAttempted(false);
    setError(null);
    setRecovery(undefined);
    setDraftOwner(userId);
  }, [userId, draftOwner, auth.profile?.discord_username]);

  useEffect(() => {
    if (!userId || draftOwner !== userId || !items.length) return;
    try {
      sessionStorage.setItem(
        CHECKOUT_DRAFT_KEY,
        JSON.stringify({
          userId,
          characterName,
          dataCenter,
          worldName,
          discordUsername,
          customerNote,
          expires: Date.now() + 30 * 60 * 1000,
        }),
      );
    } catch {
      // Checkout must still work without browser storage.
    }
  }, [
    userId,
    draftOwner,
    items.length,
    characterName,
    dataCenter,
    worldName,
    discordUsername,
    customerNote,
  ]);

  if (!hydrated || !auth.initialized || draftOwner !== userId) {
    return (
      <div className="mx-auto max-w-[960px] px-[24px] py-[40px] text-slate-400">
        Loading checkout...
      </div>
    );
  }

  if (unavailable.length) {
    const remove = async (key: string) => {
      setRemoving(true);
      setError(null);
      try {
        await removeCartItem(key);
        if ($cart.get().some((item) => item.item_key === key)) {
          setError("Could not remove this item. Please try again.");
        }
      } catch {
        setError("Could not remove this item. Please try again.");
      } finally {
        setRemoving(false);
      }
    };
    return (
      <section className="mx-auto max-w-[760px] space-y-4 px-6 py-10 text-white">
        <h1 role="alert" className="text-2xl font-bold">
          Review unavailable selections
        </h1>
        <p className="text-sm text-slate-300">
          Remove the selections below to continue with the rest of your cart. You can also open a
          service to check its current options.
        </p>
        <ul className="space-y-3">
          {unavailable.map((item) => (
            <li
              key={item.item_key}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/40 p-4"
            >
              <div className="min-w-0 break-words">
                <a
                  href={"/products/" + item.product_id}
                  className="font-bold text-[#F0C75E] underline"
                >
                  {item.product_name}
                </a>
                <p className="text-sm text-slate-300">
                  {[item.zone_name, item.tier_name, item.addon_name].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button
                type="button"
                disabled={removing}
                onClick={() => remove(item.item_key)}
                aria-label={[
                  "Remove",
                  item.product_name,
                  item.tier_name,
                  item.addon_name,
                  item.zone_name,
                ].join(" ")}
                className="rounded-full border border-rose-400/50 px-4 py-2 text-sm text-rose-200 disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <a className="inline-block text-[#F0C75E] underline" href="/cart">
          Back to Cart
        </a>
      </section>
    );
  }

  if (!userId) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px] space-y-[20px]">
        <SetupBanner />
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[28px] sm:p-[32px] text-center">
          <h1 className="text-[26px] font-extrabold text-white">Sign in to submit your order</h1>
          <p className="mt-[8px] text-[14px] text-slate-400">
            Your {totalCount} cart {totalCount === 1 ? "item" : "items"} will automatically stay
            saved when you sign in.
          </p>
          <div className="mt-[22px] flex flex-wrap justify-center gap-[12px]">
            <a
              href="/login?next=/checkout"
              className="rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] transition-colors hover:bg-[#F0C35A]"
            >
              Sign In
            </a>
            <a
              href="/register?next=/checkout"
              className="rounded-full border border-white/20 px-[24px] py-[10px] text-[14px] font-bold text-white transition-colors hover:border-[#F0C75E]/60 hover:text-[#F0C75E]"
            >
              Create Account
            </a>
          </div>
          <p className="mt-[14px] text-[12px] text-slate-400">
            Demo mode: no real payment is taken.
          </p>

          {items.length > 0 && (
            <div className="mt-[24px] rounded-[10px] border border-white/10 bg-[#0f1422]/85 p-[16px] text-left">
              <div className="flex items-center justify-between border-b border-white/10 pb-[10px]">
                <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  Saved in Your Cart ({totalCount})
                </span>
                <a
                  href="/cart"
                  className="text-[12px] font-semibold text-[#F0C75E] hover:underline"
                >
                  Edit cart
                </a>
              </div>
              <ul className="divide-y divide-white/10">
                {items.map((item) => (
                  <li
                    key={item.item_key}
                    className="flex items-start justify-between gap-[12px] py-[10px] text-[13px]"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-100">
                        {item.product_name}
                        {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                      </p>
                      <p className="mt-[2px] text-[11px] text-slate-400">
                        {[item.zone_name, item.tier_name, item.addon_name]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <span className="shrink-0 font-bold text-[#F0C75E]">
                      {item.is_quote
                        ? QUOTE_PLACEHOLDER
                        : formatMoney(item.unit_price * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-[6px] flex items-center justify-between border-t border-white/10 pt-[10px] text-[14px]">
                <span className="font-semibold text-slate-300">Estimated Total</span>
                <span className="text-[16px] font-extrabold text-[#F0C75E]">
                  {subtotal > 0 ? formatMoney(subtotal) : ""}
                  {subtotal > 0 && hasQuoteItems ? " + " : ""}
                  {hasQuoteItems ? QUOTE_PLACEHOLDER : subtotal === 0 ? "$0.00" : ""}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-[680px] px-[24px] py-[44px]">
        <div className="rounded-[12px] border border-white/10 bg-[#111827]/80 p-[32px] text-center">
          <h1 className="text-[24px] font-extrabold text-white">Nothing to check out yet</h1>
          <p className="mt-[8px] text-[14px] text-slate-400">
            Add at least one service to your cart before submitting an order.
          </p>
          <a
            href="/categories"
            className="mt-[20px] inline-block rounded-full bg-[#D9A33A] px-[24px] py-[10px] text-[14px] font-bold text-[#181104] hover:bg-[#F0C75E]"
          >
            Browse Services
          </a>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current || recovery || (currentReview && !currentReview.accepted)) return;
    setError(null);

    setAttempted(true);
    if (!characterName.trim() || !discordUsername.trim()) {
      document
        .getElementById(!characterName.trim() ? "character-name" : "discord-username")
        ?.focus();
      return;
    }

    const serverRegion = worldName.trim() ? `${dataCenter} / ${worldName.trim()}` : dataCenter;

    const payloadSignature = JSON.stringify({
      userId,
      lines: items.map((item) => [item.item_key, item.quantity, item.unit_price, item.is_quote]),
      characterName: characterName.trim(),
      serverRegion,
      discordUsername: discordUsername.trim(),
      customerNote: customerNote.trim(),
    });
    if (submitAttempt.current?.signature !== payloadSignature) {
      submitAttempt.current = {
        signature: payloadSignature,
        requestId: createCheckoutRequestId(),
      };
    }

    inFlight.current = true;
    setSubmitting(true);
    let res: Awaited<ReturnType<typeof createOrderFromCart>>;
    try {
      res = await createOrderFromCart(
        items,
        {
          character_name: characterName,
          server_region: serverRegion,
          discord_username: discordUsername,
          customer_note: customerNote,
        },
        { requestId: submitAttempt.current.requestId },
      );
    } catch {
      setRecovery("orders");
      setError("We couldn’t confirm submission. Check My Orders before trying again.");
      return;
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }

    if ($auth.get().user?.id !== userId) return;
    if (res.changes) {
      const updated = [...items];
      for (const change of res.changes) {
        updated[change.index] = {
          ...items[change.index],
          unit_price: change.unit_price,
          is_quote: change.is_quote,
        };
      }
      setReview({ cart, userId, previous: items, updated, accepted: false });
      return;
    }
    if (res.invalidKeys?.length) {
      setRejected(res.invalidKeys);
      window.scrollTo(0, 0);
      return;
    }
    if (!res.ok || !res.order) {
      setRecovery(res.recovery);
      setError(res.error || "Could not create order. Please try again.");
      return;
    }

    inFlight.current = true;
    clearCheckoutDraft();
    window.location.href = `/orders/detail?id=${encodeURIComponent(res.order.id)}&created=1`;
  };

  return (
    <div className="mx-auto max-w-[1080px] px-[16px] py-[26px] sm:px-[24px] sm:py-[34px]">
      <a
        href="/cart"
        className="inline-flex items-center gap-[6px] text-[13px] font-semibold text-slate-400 hover:text-white"
      >
        <ArrowLeft className="h-[14px] w-[14px]" /> Back to Cart
      </a>

      <h1 className="mt-[10px] text-[30px] font-extrabold text-white">Submit Order</h1>
      <p className="mt-[4px] text-[13px] text-slate-400">
        Fill in sample reservation details below. Everything runs locally in your browser — no real
        payment or backend call is sent.
      </p>

      {mergeNotice && mergeNotice.existingItemCount > 0 && (
        <div
          role="status"
          className="mt-[18px] flex items-start justify-between gap-[12px] rounded-[10px] border border-[#F0C75E]/40 bg-[#F0C75E]/10 px-[16px] py-[12px] text-[13px] text-[#FDE68A]"
        >
          <div className="flex items-start gap-[10px]">
            <Info className="mt-[2px] h-[16px] w-[16px] shrink-0 text-[#F0C75E]" />
            <p className="leading-relaxed">
              Heads up: your guest cart ({mergeNotice.guestItemCount}{" "}
              {mergeNotice.guestItemCount === 1 ? "item" : "items"}) was merged with{" "}
              <strong className="text-white">
                {mergeNotice.existingItemCount}{" "}
                {mergeNotice.existingItemCount === 1 ? "item" : "items"}
              </strong>{" "}
              previously saved in your account. Review the Order Snapshot or{" "}
              <a href="/cart" className="font-bold text-white underline hover:text-[#F0C75E]">
                edit your cart
              </a>{" "}
              before placing the order.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismissCartMergeNotice()}
            aria-label="Dismiss notice"
            className="shrink-0 cursor-pointer rounded p-[2px] text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-[15px] w-[15px]" />
          </button>
        </div>
      )}

      <div className="mt-[24px] grid gap-[24px] lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <form
          noValidate
          onSubmit={handleSubmit}
          className="space-y-[18px] rounded-[12px] border border-white/10 bg-[#111827]/80 p-[18px] sm:p-[24px]"
        >
          <h2 className="text-[18px] font-bold text-white">Character &amp; Contact Information</h2>

          <div className="grid gap-[16px] sm:grid-cols-2">
            <div>
              <label
                htmlFor="character-name"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Player Handle / Character Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                id="character-name"
                aria-invalid={missingCharacter}
                aria-describedby={missingCharacter ? "character-name-error" : undefined}
                value={characterName}
                onChange={(e) => setCharacterName(e.target.value)}
                placeholder="e.g. SableValkyrie"
                className="aria-invalid:border-rose-400 w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[16px] text-white outline-none focus:border-[#F0C75E]/70 sm:text-[14px]"
              />
              {missingCharacter && (
                <p id="character-name-error" role="alert" className="mt-1 text-sm text-rose-300">
                  Enter your player handle or character name.
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="discord-username"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Contact Handle (Discord / Tag) <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                required
                id="discord-username"
                aria-invalid={missingDiscord}
                aria-describedby={missingDiscord ? "discord-username-error" : undefined}
                value={discordUsername}
                onChange={(e) => setDiscordUsername(e.target.value)}
                placeholder="e.g. yourname"
                className="aria-invalid:border-rose-400 w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[16px] text-white outline-none focus:border-[#F0C75E]/70 sm:text-[14px]"
              />
              {missingDiscord && (
                <p id="discord-username-error" role="alert" className="mt-1 text-sm text-rose-300">
                  Enter a contact handle.
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-[16px] sm:grid-cols-2">
            <div>
              <label
                htmlFor="dataCenter"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Region / Server Cluster <span className="text-rose-400">*</span>
              </label>
              <select
                id="dataCenter"
                value={dataCenter}
                onChange={(e) => setDataCenter(e.target.value)}
                className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[16px] text-white outline-none focus:border-[#F0C75E]/70 sm:text-[14px]"
              >
                {SERVICE_REGIONS.map((dc) => (
                  <option key={dc} value={dc}>
                    {dc}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="worldName"
                className="mb-[5px] block text-[12px] font-semibold text-slate-300"
              >
                Sub-Region / World (Optional)
              </label>
              <input
                id="worldName"
                type="text"
                value={worldName}
                onChange={(e) => setWorldName(e.target.value)}
                placeholder="e.g. Central-01, East-02"
                className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[16px] text-white outline-none focus:border-[#F0C75E]/70 sm:text-[14px]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="customer-note"
              className="mb-[5px] block text-[12px] font-semibold text-slate-300"
            >
              Notes / Preferred Time / Custom Details
            </label>
            <textarea
              id="customer-note"
              aria-describedby="note-warning"
              rows={4}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder={
                hasQuoteItems
                  ? "Describe your custom request, current progress, preferred schedule, or job..."
                  : "Optional: preferred schedule, job/role, or any special requests..."
              }
              className="w-full rounded-[7px] border border-white/15 bg-[#0f1422] px-[13px] py-[10px] text-[14px] text-white outline-none focus:border-[#F0C75E]/70"
            />
            <p id="note-warning" className="mt-2 text-xs leading-relaxed text-slate-300">
              Demo safety note: never include real passwords or verification codes in order notes.
            </p>
          </div>

          {currentReview && (
            <section className="space-y-3 rounded-lg border border-amber-400/50 bg-amber-400/10 p-4 text-sm">
              <h3 role="alert" className="font-bold text-amber-200">
                Prices changed. No order was placed.
              </h3>
              <ul className="space-y-2">
                {items.map((item, i) => {
                  const old = currentReview.previous[i];
                  if (old === item) return null;
                  return (
                    <li key={item.item_key} className="break-words">
                      {[item.product_name, item.zone_name, item.tier_name, item.addon_name]
                        .filter(Boolean)
                        .join(" · ")}
                      <div className="font-semibold">
                        {priceLabel(old)} → {priceLabel(item)} per unit × {item.quantity}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p>
                Updated total:{" "}
                <strong>
                  {subtotal > 0 && formatMoney(subtotal)}
                  {subtotal > 0 && hasQuoteItems && " + "}
                  {hasQuoteItems ? QUOTE_PLACEHOLDER : subtotal === 0 && "$0.00"}
                </strong>
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={currentReview.accepted}
                  disabled={submitting}
                  onChange={(e) => setReview({ ...currentReview, accepted: e.target.checked })}
                />
                I’ve reviewed the updated prices and any items requiring a quote.
              </label>
              <a href="/cart" className="inline-block underline">
                Return to cart without ordering
              </a>
            </section>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[7px] border border-rose-400/35 bg-rose-500/10 px-[12px] py-[9px] text-[13px] text-rose-200"
            >
              {error}{" "}
              {!recovery && (
                <a href="/cart" className="underline">
                  Review cart
                </a>
              )}
              {recovery === "cart" && (
                <a href="/orders" className="underline">
                  My Orders
                </a>
              )}
              {recovery === "orders" && (
                <a href="/cart" className="underline">
                  Review cart
                </a>
              )}
            </div>
          )}

          {recovery ? (
            <a
              className="block rounded-full bg-[#D9A33A] py-[13px] text-center font-extrabold text-[#181104] hover:bg-[#F0C35A]"
              href={
                recovery === "login"
                  ? "/login?reauth=1&next=/checkout"
                  : recovery === "cart"
                    ? "/cart"
                    : "/orders"
              }
            >
              {recovery === "login"
                ? "Sign In Again"
                : recovery === "cart"
                  ? "Review Cart"
                  : "Check My Orders"}
            </a>
          ) : (
            <button
              type="submit"
              disabled={submitting || Boolean(currentReview && !currentReview.accepted)}
              className="flex w-full cursor-pointer items-center justify-center gap-[8px] rounded-full bg-[#D9A33A] py-[13px] text-[15px] font-extrabold text-[#181104] transition-colors hover:bg-[#F0C35A] disabled:opacity-50"
            >
              <ShieldCheck className="h-[18px] w-[18px]" />
              <span>{submitting ? "Submitting Order..." : "Place Order"}</span>
            </button>
          )}
        </form>

        {/* 订单快照预览 */}
        <aside className="rounded-[12px] border border-white/10 bg-[#111827]/85 p-[22px] lg:sticky lg:top-[80px]">
          <h2 className="text-[17px] font-bold text-white">Order Snapshot ({totalCount})</h2>

          <div className="mt-[14px] divide-y divide-white/10">
            {items.map((item) => (
              <div key={item.item_key} className="py-[10px] text-[13px]">
                <div className="flex justify-between gap-[10px]">
                  <span className="font-bold text-slate-100">
                    {item.product_name}
                    {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                  </span>
                  <span className="shrink-0 font-bold text-[#F0C75E]">
                    {item.is_quote
                      ? QUOTE_PLACEHOLDER
                      : formatMoney(item.unit_price * item.quantity)}
                  </span>
                </div>
                <div className="mt-[3px] text-[11px] text-slate-400">
                  {[
                    item.zone_name && `Zone: ${item.zone_name}`,
                    item.tier_name && `Tier: ${item.tier_name}`,
                    item.addon_name && `Add-on: ${item.addon_name}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {item.is_quote && (
                  <p className="mt-[2px] text-[11px] text-[#F0C75E]">{QUOTE_NOTE_EN}</p>
                )}
              </div>
            ))}
          </div>

          <div className="mt-[14px] flex items-baseline justify-between border-t border-white/10 pt-[14px]">
            <span className="text-[14px] font-semibold text-slate-300">Total</span>
            <span className="text-[22px] font-extrabold text-[#F0C75E]">
              {subtotal > 0 ? formatMoney(subtotal) : ""}
              {subtotal > 0 && hasQuoteItems ? " + " : ""}
              {hasQuoteItems ? QUOTE_PLACEHOLDER : subtotal === 0 ? "$0.00" : ""}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            {items.every((item) => item.is_quote)
              ? "All items need a quote. The demo price increase only applies to fixed prices."
              : "You’ll review any price changes before an order is created."}
            {hasQuoteItems &&
              " After booking, switch to Support to confirm quotes in Staff Orders."}
          </p>
        </aside>
      </div>
    </div>
  );
}
