// Start is the number of completed stages. Keep preview indices tied to the
// original stages even when several upgrade paths share a target weapon.
export function weaponUpgrades({ tiers, fullUpgradePrice }) {
  const stages = tiers.filter((t) => !t.quote);
  const options = [];
  for (let start = 0; start < stages.length; start++) {
    let sum = 0;
    for (let end = start; end < stages.length; end++) {
      const target = stages[end];
      sum += Math.round(target.price * 100);
      const full = start === 0 && end === stages.length - 1;
      const from = start ? stages[start - 1].name : "From scratch";
      options.push({
        start,
        end,
        wide: true,
        quote: false,
        name: `${from} → ${target.name}`,
        label: target.name,
        price: full ? fullUpgradePrice : sum / 100,
        desc:
          end === start
            ? target.desc
            : `Includes stages ${start + 1}–${end + 1}.` +
              (full ? ` Save $${sum / 100 - fullUpgradePrice} with the full upgrade.` : ""),
      });
    }
  }
  return options.concat(
    tiers
      .filter((t) => t.quote)
      .map((t) => ({
        ...t,
        start: -1,
        end: -1,
        label: t.name,
      })),
  );
}
