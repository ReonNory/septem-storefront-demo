import { summarizeSelection } from "./productSelection";
import { addToCart, type AddCartInput } from "@/lib/cartStore";
import { initAuth, $auth } from "@/lib/authStore";
import { QUOTE_PLACEHOLDER } from "@/lib/config";

// 价格档位切换 + 加入购物车 / 立即下单（按钮 / 下拉 / 职能+等级两级 / 多区域 都支持）
export function initProductOrder() {
  const panel = document.getElementById("product-order-panel");
  const priceEl = document.getElementById("tier-price");
  const descEl = document.getElementById("tier-desc");
  const quoteNoteEl = document.getElementById("quote-note");
  if (!panel || !priceEl) return;

  const productId = Number(panel.dataset.productId || "0");
  const productName = panel.dataset.productName || "";
  const productImage = panel.dataset.productImage || "";

  const roleSel = document.getElementById("role-select") as HTMLSelectElement | null;
  const select = document.getElementById("tier-select") as HTMLSelectElement | null;
  const warningEl = document.getElementById("addon-warning");

  const activeTierBtn = document.querySelector<HTMLElement>(".tier-btn.is-active");
  const initialSelectOpt = select ? select.options[select.selectedIndex] : null;

  let basePrice =
    activeTierBtn?.dataset.price ??
    initialSelectOpt?.dataset.price ??
    panel.dataset.basePrice ??
    "0";
  let baseTierName = activeTierBtn?.dataset.name ?? initialSelectOpt?.dataset.name ?? "";
  let isCurrentQuote =
    activeTierBtn?.dataset.quote === "1" || initialSelectOpt?.dataset.quote === "1";

  const getSelectedAddon = () => {
    const box = document.querySelector<HTMLInputElement>(".addon-box:checked");
    if (!box) return null;
    return {
      name: box.dataset.name ?? "",
      price: parseFloat(box.dataset.price ?? "0"),
    };
  };

  const stacks = document.getElementById("stack-controls");
  const stackCount = document.querySelector<HTMLSelectElement>("#stack-count");
  const minus = document.querySelector<HTMLButtonElement>("#stack-minus");
  const plus = document.querySelector<HTMLButtonElement>("#stack-plus");
  const stackSummary = document.getElementById("stack-summary");
  const quantity = () => (stacks && !stacks.hidden && stackCount ? Number(stackCount.value) : 1);

  const delivery = document.getElementById("delivery-estimate");
  const serviceModeLabel = document.getElementById("service-mode-label");
  const serviceModeDesc = document.getElementById("service-mode-desc");
  const bar = document.getElementById("quick-order");
  const quickBuy = document.getElementById("quick-buy");
  const quickPrice = document.getElementById("quick-price");
  const quickOption = document.getElementById("quick-option");

  const selection = () =>
    summarizeSelection({
      tier: baseTierName,
      group: roleSel?.selectedOptions[0]?.text,
      price: Number(basePrice),
      quote: isCurrentQuote,
      addon: getSelectedAddon(),
      requiresAddon: Boolean(document.querySelector(".addon-box")),
      minimumAddon: Number(panel.dataset.minAddon),
      quantity: quantity(),
    });

  const syncQuickOrder = (summary = selection()) => {
    if (!quickPrice || !quickOption) return;
    const { item, displayPrice } = summary;
    quickPrice.textContent = displayPrice;
    const label = [item.tier_name, item.addon_name].filter(Boolean).join(" · ") || productName;
    quickOption.textContent = item.quantity > 1 ? item.quantity + " × " + label : label;
  };

  const refreshTotal = () => {
    if (delivery?.dataset.standard) {
      delivery.textContent =
        isCurrentQuote || baseTierName === "BiS" ? "Flexible" : delivery.dataset.standard;
    }
    if (serviceModeLabel && serviceModeDesc) {
      const isTradableStack = Boolean(stacks && !stacks.hidden);
      serviceModeLabel.textContent = isTradableStack ? "Stack multiplier enabled" : "Demo Service";
      serviceModeDesc.textContent = isTradableStack
        ? "Stackable resource pack — adjust quantity right on this page. Fixed services use standard demo booking."
        : "Play on your own account while a coach guides you through the session.";
    }

    const summary = selection();
    priceEl.textContent = summary.displayPrice;
    syncQuickOrder(summary);
    quoteNoteEl?.classList.toggle("hidden", !isCurrentQuote);
    if (isCurrentQuote) return;
    if (stacks && !stacks.hidden && minus && plus && stackSummary) {
      const size = Number(
        document.querySelector<HTMLElement>(".tier-btn.is-active")?.dataset.stackSize,
      );
      minus.disabled = quantity() <= 1;
      plus.disabled = quantity() >= 99;
      stackSummary.textContent =
        (size * quantity()).toLocaleString("en-US") +
        " items · $" +
        Number(basePrice).toFixed(2) +
        " per stack";
    }

    if (!summary.needsAddon) warningEl?.classList.add("hidden");
  };

  const applyPrice = (
    price: string | undefined,
    desc: string | undefined,
    name?: string,
    isQuote?: boolean,
  ) => {
    basePrice = price ?? "0";
    if (name !== undefined) baseTierName = name;
    isCurrentQuote = Boolean(isQuote);
    refreshTotal();
    if (descEl) descEl.textContent = desc || "";
  };

  if (stackCount && stacks) {
    const step = (by: number) => {
      stackCount.value = String(Math.min(99, Math.max(1, quantity() + by)));
      refreshTotal();
    };
    minus?.addEventListener("click", () => step(-1));
    plus?.addEventListener("click", () => step(1));
    stackCount.addEventListener("change", refreshTotal);
    refreshTotal();
  }

  // 附加项单选：勾一个就取消其它；勾选/取消后刷新总价
  document.addEventListener("change", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.classList.contains("addon-box")) return;
    const box = target as HTMLInputElement;
    if (box.checked) {
      document.querySelectorAll<HTMLInputElement>(".addon-box").forEach((other) => {
        if (other !== box) other.checked = false;
      });
      warningEl?.classList.add("hidden");
    }
    refreshTotal();
  });

  // 加入购物车 & 立即下单（常规商品）
  const addBtn = document.getElementById("btn-add-to-cart");
  const buyBtn = document.getElementById("btn-buy-now");

  const actions = document.querySelectorAll<HTMLButtonElement>(
    "#btn-add-to-cart, #btn-buy-now, #quick-buy, [data-zone-add], [data-zone-buy]",
  );
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "alert");
  feedback.className = "mt-2 text-sm text-rose-300";
  let pending = false;
  const purchase = async (button: HTMLElement, input: AddCartInput, checkout: boolean) => {
    if (pending) return;
    pending = true;
    feedback.remove();
    const original = [...button.childNodes];
    actions.forEach((b) => {
      b.disabled = true;
    });
    button.setAttribute("aria-busy", "true");
    button.textContent = checkout ? "Preparing checkout…" : "Adding…";
    const release = () => {
      button.replaceChildren(...original);
      button.removeAttribute("aria-busy");
      actions.forEach((b) => {
        b.disabled = false;
      });
      pending = false;
    };
    try {
      await initAuth();
      if (!$auth.get().initialized) throw new Error("Session not ready");
      const result = await addToCart(input);
      if (result.limitExceeded) {
        release();
        feedback.textContent =
          "Your cart can hold up to 99 of this selection. Reduce the quantity and try again.";
        button.after(feedback);
        return;
      }
      if (!result.ok) throw new Error("Cart update failed");
      if (checkout) {
        // A restored back/forward-cache page needs its original controls.
        window.addEventListener("pageshow", release, { once: true });
        window.location.assign("/checkout");
        return;
      }
      button.textContent = "Added ✓";
      window.setTimeout(release, 550);
    } catch {
      release();
      feedback.textContent =
        "We couldn’t confirm this selection. Check your cart before trying again.";
      button.after(feedback);
    }
  };

  const handleNormalOrder = (
    redirectToCheckout: boolean,
    trigger = redirectToCheckout ? buyBtn : addBtn,
  ) => {
    const summary = selection();
    if (summary.needsAddon) {
      warningEl?.classList.remove("hidden");
      warningEl?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (trigger)
      void purchase(
        trigger,
        {
          product_id: productId,
          product_name: productName,
          product_image: productImage,
          ...summary.item,
        },
        redirectToCheckout,
      );
  };

  if (bar && quickBuy && buyBtn) {
    syncQuickOrder();
    quickBuy.addEventListener("click", () => handleNormalOrder(true, quickBuy));
    const observer = new IntersectionObserver(
      ([entry]) => {
        bar.hidden = entry.isIntersecting;
      },
      { rootMargin: "-60px 0px 0px 0px" },
    );
    observer.observe(buyBtn);
  }

  addBtn?.addEventListener("click", () => {
    void handleNormalOrder(false);
  });
  buyBtn?.addEventListener("click", () => {
    void handleNormalOrder(true);
  });

  // 所有档位按钮 & 区域下单统一走委托，动态重建的按钮也能用
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;

    // 区域卡片：加入购物车 / 立即下单
    const zoneAddBtn = target?.closest<HTMLElement>("[data-zone-add]");
    const zoneBuyBtn = target?.closest<HTMLElement>("[data-zone-buy]");
    const zoneButton = zoneBuyBtn ?? zoneAddBtn;
    if (zoneButton) {
      const card = zoneButton.closest<HTMLElement>(".zone-card");
      if (!card) return;
      const activeZoneOpt = card.querySelector<HTMLElement>(".zone-tier-btn.is-active");
      const zoneName = card.dataset.zoneName || "";
      const tierName = activeZoneOpt?.dataset.name || card.dataset.zoneDefaultTier || "";
      const isQuote = activeZoneOpt
        ? activeZoneOpt.dataset.quote === "1"
        : card.dataset.zoneDefaultQuote === "1";
      const priceNum = parseFloat(activeZoneOpt?.dataset.price ?? card.dataset.zonePrice ?? "0");

      void purchase(
        zoneButton,
        {
          product_id: productId,
          product_name: productName,
          product_image: productImage,
          zone_name: zoneName,
          tier_name: tierName,
          addon_name: "",
          unit_price: isQuote ? 0 : priceNum,
          is_quote: isQuote,
          quantity: 1,
        },
        Boolean(zoneBuyBtn),
      );
      return;
    }

    // 区域档位（知识等级 / 成就）：点一次选中，再点取消并恢复默认价
    const zoneBtn = target?.closest<HTMLElement>(".zone-tier-btn");
    if (zoneBtn) {
      const card = zoneBtn.closest<HTMLElement>(".zone-card");
      const priceEl2 = card?.querySelector<HTMLElement>(".zone-price");
      const quoteNote2 = card?.querySelector<HTMLElement>(".zone-quote-note");
      const wasActive = zoneBtn.classList.contains("is-active");
      card?.querySelectorAll<HTMLElement>(".zone-tier-btn").forEach((b) => {
        b.classList.remove("is-active");
      });
      if (wasActive) {
        const defQuote = card?.dataset.zoneDefaultQuote === "1";
        if (priceEl2) {
          priceEl2.textContent = defQuote ? QUOTE_PLACEHOLDER : `$${card?.dataset.zonePrice}`;
        }
        quoteNote2?.classList.toggle("hidden", !defQuote);
        return;
      }
      zoneBtn.classList.add("is-active");
      const isQ = zoneBtn.dataset.quote === "1";
      if (priceEl2) {
        priceEl2.textContent = isQ ? QUOTE_PLACEHOLDER : `$${zoneBtn.dataset.price}`;
      }
      quoteNote2?.classList.toggle("hidden", !isQ);
      return;
    }

    const btn = target?.closest<HTMLElement>(".tier-btn");
    if (!btn) return;
    document.querySelectorAll(".tier-btn").forEach((b) => {
      b.classList.remove("is-active");
    });
    btn.classList.add("is-active");
    if (stacks && stackCount) {
      if (btn.dataset.name !== baseTierName) stackCount.value = "1";
      stacks.hidden = !btn.dataset.stackSize;
    }
    applyPrice(btn.dataset.price, btn.dataset.desc, btn.dataset.name, btn.dataset.quote === "1");

    // 档位自带武器外观时，切换底部预览
    const tierIndex = btn.dataset.tierIndex;
    if (tierIndex !== undefined) {
      document.querySelectorAll<HTMLElement>(".tier-weapons-group").forEach((g) => {
        g.classList.toggle("hidden", g.dataset.tier !== tierIndex);
      });
    }
  });

  const weaponStart = document.querySelector<HTMLSelectElement>("#weapon-start");
  if (weaponStart) {
    const updateTargets = () => {
      const previous =
        document.querySelector<HTMLElement>(".tier-btn.is-active")?.dataset.tierIndex;
      const targets = Array.from(
        document.querySelectorAll<HTMLButtonElement>("[data-upgrade-start]"),
      );
      const available = targets.filter((btn) => {
        const show =
          btn.dataset.upgradeStart === weaponStart.value || btn.dataset.upgradeStart === "-1";
        btn.style.display = show ? "" : "none";
        return show;
      });
      (available.find((btn) => btn.dataset.tierIndex === previous) ?? available[0]).click();
    };
    weaponStart.addEventListener("change", updateTargets);
    updateTargets();
  }

  // 长列表用下拉
  if (select) {
    select.addEventListener("change", () => {
      const opt = select.options[select.selectedIndex];
      applyPrice(opt.dataset.price, opt.dataset.desc, opt.dataset.name, opt.dataset.quote === "1");
    });
  }

  // 两级选择：先选分组（职能），再选组内选项（等级）
  const cfgEl = document.getElementById("tier-config");
  const levelWrap = document.getElementById("level-buttons");
  if (cfgEl && roleSel && levelWrap) {
    const groups = JSON.parse(cfgEl.dataset.groups || "[]");
    const renderLevels = (gi: number) => {
      const g = groups[gi];
      if (!g) return;
      const n = g.options.length;
      levelWrap.className = `mt-[8px] grid gap-[6px] ${
        n === 1
          ? "grid-cols-1"
          : n === 2
            ? "grid-cols-2"
            : n === 3
              ? "grid-cols-3"
              : "grid-cols-2 sm:grid-cols-4"
      }`;
      levelWrap.replaceChildren(
        ...g.options.map(
          (o: { name: string; price: number; desc?: string; quote?: boolean }, i: number) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `tier-btn level-btn w-full rounded-[6px] border border-white/15 px-[6px] py-[8px] text-center text-[12px] font-semibold text-slate-200 transition-colors${i === 0 ? " is-active" : ""}`;
            btn.dataset.price = String(o.price);
            btn.dataset.name = o.name;
            btn.dataset.quote = o.quote ? "1" : "";
            btn.dataset.desc = o.desc ?? "";
            btn.textContent = o.name;
            return btn;
          },
        ),
      );
      applyPrice(
        String(g.options[0].price),
        g.options[0].desc,
        g.options[0].name,
        Boolean(g.options[0].quote),
      );
    };
    roleSel.addEventListener("change", () => renderLevels(Number(roleSel.value)));
  }
}
