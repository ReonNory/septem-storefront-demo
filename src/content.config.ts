// 1. Import utilities from `astro:content`
import { defineCollection, z } from "astro:content";

// 2. Import loader(s)
import { file } from "astro/loaders";

// 3. Define your collection(s)
const categories = defineCollection({
  loader: file("src/data/categories.json", { parser: (t) => JSON.parse(t) }),
  schema: z.object({
    slug: z.string(),
    category: z.string(),
    title: z.string(),
    description: z.string(),
    // group = 侧边栏一级分类；item = 展开后的二级分类
    kind: z.enum(["group", "item"]).default("group"),
    // item 指向所属 group 的 slug
    parent: z.string().optional(),
    // 同级排序（0 起，越小越靠前）
    order: z.number().default(0),
    // Category hero background (2800x800); defaults to /bkgImg.svg
    heroBg: z.string().optional(),
    // 无链接的分组标题（如 The Arcadion）
    heading: z.boolean().optional(),
    // 该组默认展示几个子项（其余收进 Others）
    maxVisible: z.number().optional(),
  }),
});
const products = defineCollection({
  loader: file("src/data/products.json", { parser: (t) => JSON.parse(t) }),
  schema: z.object({
    id: z.number(),
    name: z.string(),
    image: z.string(),
    detailImg: z.string().optional(),
    // Product hero fading background image
    heroBg: z.string().optional(),
    // 像素风主图：放大时用锐利渲染而不是平滑插值
    pixelArt: z.boolean().optional(),
    // 列表内排序（越小越靠前），不填则按 id
    order: z.number().optional(),
    // 后台占位：数据留着、商品页仍可访问，但不出现在任何列表/入口里
    hidden: z.boolean().optional(),
    guide: z.boolean().optional(),
    // 同一分类内的分行标题（如同一个分类下的不同区块）
    section: z.string().optional(),
    description: z.string(),
    category: z.array(z.string()),
    tag: z.string(),
    price: z.number(),
    highlights: z.array(z.string()),
    url: z.string().optional(),
    deliveryEstimate: z.string().min(1).optional(),
    eta: z.number().optional(),
    help: z
      .object({
        what: z.array(z.string()),
        how: z.array(z.string()),
        req: z.array(z.string()),
      })
      .optional(),
    // Reward preview cards per class
    // 详情页主图的裁剪焦点（object-position），如 "50% 25%"；
    // 不填用 center。高图/顶部有主体的立绘往上挪，像素图保持居中
    imagePosition: z.string().optional(),

    // 卡片直接跳外部（如 Discord），不填就走 /products/{id}
    externalUrl: z.string().optional(),
    customInquiry: z.boolean().optional(),
    serviceLink: z
      .object({
        id: z.number(),
        label: z.string(),
      })
      .optional(),

    // 价格档位（同一服务可选不同套餐）
    fullUpgradePrice: z.number().positive().optional(),
    tiers: z
      .array(
        z.object({
          name: z.string(),
          price: z.number(),
          desc: z.string().optional(),
          // 跨两列显示（名字很长时用）
          wide: z.boolean().optional(),
          stackSize: z.number().int().positive().optional(),
          // 价格面议：按钮上不显示金额，只显示 Quote
          quote: z.boolean().optional(),
          // 该档位对应的武器外观预览
          weapons: z
            .array(
              z.object({
                job: z.string(),
                name: z.string(),
                image: z.string().optional(),
              }),
            )
            .optional(),
        }),
      )
      .optional(),

    // 附加项（可多选，价格累加到总价上，如装修的 Full Design / Replication / OOB）
    addons: z
      .array(
        z.object({
          name: z.string(),
          price: z.number(),
          desc: z.string().optional(),
        }),
      )
      .optional(),

    // 两级选择：先选分组（如职能），再选组内选项（如 80/90/100）
    tierGroups: z
      .array(
        z.object({
          name: z.string(),
          options: z.array(
            z.object({
              name: z.string(),
              price: z.number(),
              desc: z.string().optional(),
              quote: z.boolean().optional(),
            }),
          ),
        }),
      )
      .optional(),

    // Multi-zone stacked product layout
    zones: z
      .array(
        z.object({
          name: z.string(),
          description: z.string(),
          price: z.number(),
          eta: z.number().optional(),
          image: z.string().optional(),
          // 该区域内可选的档位（如知识等级 1-10/11-20）
          tiers: z
            .array(
              z.object({
                name: z.string(),
                price: z.number(),
                desc: z.string().optional(),
                quote: z.boolean().optional(),
              }),
            )
            .optional(),
          highlights: z.array(z.string()).optional(),
          // 该区域内的成就/称号列表
          achievements: z
            .array(
              z.object({
                name: z.string(),
                price: z.number(),
                desc: z.string().optional(),
              }),
            )
            .optional(),
        }),
      )
      .optional(),

    // 坐骑展示（成就/坐骑类商品）
    mounts: z
      .array(
        z.object({
          name: z.string(),
          note: z.string().optional(),
          image: z.string().optional(),
        }),
      )
      .optional(),

    rewards: z
      .object({
        weapons: z.array(
          z.object({
            job: z.string(),
            name: z.string(),
            image: z.string().optional(),
          }),
        ),
      })
      .optional(),
  }),
});

// 4. Export a single `collections` object to register your collection(s)
export const collections = { categories, products };
