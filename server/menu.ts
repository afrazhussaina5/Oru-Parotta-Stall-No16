import type { Tx } from "./store.js";
import {
  categories,
  emptyConfig,
  type Catalog,
  type Config,
  type Item,
} from "../src/model.js";
import { setItem } from "./orders.js";

type DishVariant = {
  id: string;
  price: number;
  veg: boolean;
  egg?: boolean;
  curry?: boolean;
  variant?: string;
};

const dishes: {
  id: string;
  name: string;
  category?: string;
  image?: string;
  badge?: string;
  description: string;
  variants: DishVariant[];
}[] = [
  {
    id: "formal",
    name: "Classic Kerala Parotta (2 Pcs)",
    description:
      "Classic soft and flaky Malabar parotta folded fresh off the tawa, served with rich, comforting curry.",
    variants: [
      { id: "formal-veg", price: 69, veg: true, curry: true },
      { id: "formal-nonveg", price: 99, veg: false, curry: true },
    ],
  },
  {
    id: "bun",
    name: "Bun Parotta (2 Pcs)",
    description:
      "Thick, puffy Madurai-style bun parotta with crisp golden swirls outside, soft airy layers inside, served with rich curry.",
    variants: [
      { id: "bun-veg", price: 89, veg: true, curry: true },
      { id: "bun-nonveg", price: 110, veg: false, curry: true },
    ],
  },
  {
    id: "killi-combo",
    name: "Killi 3-Layer Combo (Buy 2)",
    category: "Combos",
    image: "/food/killi.jpg",
    badge: "Save ₹50",
    description:
      "2 × 3-Layer Non-Veg Killi Parotta steamed in fragrant banana leaf with rich salna — Buy 2 for ₹300.",
    variants: [{ id: "killi-combo", price: 300, veg: false, curry: false }],
  },
  {
    id: "killi",
    name: "Killi Parotta",
    image: "/food/killi.jpg",
    badge: "#Banana Leaf Surprise (Kizhi)",
    description:
      "Hand-torn flaky parotta soaked in slow-simmered spicy salna gravy, sealed and steamed in a fragrant banana leaf.",
    variants: [
      {
        id: "killi-nonveg",
        price: 175,
        veg: false,
        curry: true,
        variant: "Non-Veg · 3 Layer",
      },
      {
        id: "killi-2layer",
        price: 150,
        veg: false,
        curry: true,
        variant: "Non-Veg · 2 Layer",
      },
    ],
  },
  {
    id: "nool",
    name: "Nool Parotta (2 Pcs)",
    badge: "#SpiderWebParotta",
    description:
      "Delicate, thread-like string parotta coiled into crisp golden layers with a melt-in-mouth centre and warm curry.",
    variants: [
      { id: "nool-veg", price: 95, veg: true, curry: true },
      { id: "nool-nonveg", price: 125, veg: false, curry: true },
    ],
  },
  {
    id: "kuthu",
    name: "Kuthu Parotta",
    image: "/food/kuthu.jpg",
    badge: "#TawaChopParotta",
    description:
      "Finely minced parotta tossed hot on the iron tawa with onions, curry leaves, crushed spices, and hearty non-veg curry.",
    variants: [
      {
        id: "kuthu-nonveg",
        price: 149,
        veg: false,
        curry: true,
        variant: "Non-Veg · Regular",
      },
      {
        id: "kuthu-nonveg-mini",
        price: 125,
        veg: false,
        curry: true,
        variant: "Non-Veg · Mini",
      },
    ],
  },
  {
    id: "kuthu-egg",
    name: "Egg Kuthu Parotta",
    badge: "#TawaChopParotta",
    image: "/food/kuthu.jpg",
    description:
      "Finely minced parotta scrambled hot on the iron tawa with farm-fresh eggs, onions, curry leaves, and bold spices.",
    variants: [
      {
        id: "kuthu-egg",
        price: 125,
        veg: false,
        egg: true,
        curry: false,
        variant: "Egg · Regular",
      },
      {
        id: "kuthu-egg-mini",
        price: 99,
        veg: false,
        egg: true,
        curry: false,
        variant: "Egg · Mini",
      },
    ],
  },
  {
    id: "gopi",
    name: "Gobi Parotta (2 Pcs)",
    image: "/food/gobi.jpg",
    description:
      "Flaky layered parotta paired with crispy cauliflower gobi tossed in bold, tangy South Indian masala.",
    variants: [
      {
        id: "gopi-veg",
        price: 95,
        veg: true,
        curry: false,
        variant: "With Gobi Curry",
      },
    ],
  },
  {
    id: "kaju",
    name: "Masala Roasted Kaju",
    category: "Specials",
    image: "/food/kaju.avif",
    description:
      "Crispy golden-roasted whole cashews tossed in bold South Indian masala, crushed pepper, and fragrant curry leaves.",
    variants: [{ id: "kaju", price: 99, veg: true, curry: false }],
  },
];

const extraDescription =
  "One freshly griddled, flaky Malabar parotta to pair with extra curry or your favourite dish.";

const legacyDescriptions = new Set([
  "",
  "Puffy, golden layers with a soft centre.",
  "Hand-torn parotta soaked in rich gravy.",
  "Finely chopped parotta tossed on the tawa.",
  "Delicate, thread-like layers with crisp edges.",
  "Flaky parotta tossed with spiced cauliflower gobi masala.",
  "Classic layered parotta served with vegetable kurma.",
  "Classic soft and flaky Malabar parotta folded fresh off the tawa, served with creamy vegetable kurma.",
  "One extra flaky parotta.",
]);

export function defaultItemDescription(item: Pick<Item, "id" | "description">) {
  if (!legacyDescriptions.has(item.description.trim())) return item.description;
  if (item.id === "item9") return extraDescription;
  return defaultMeals(0).find((m) => m.id === item.id)?.description ?? item.description;
}

const base = { category: "Parottas", enabled: true, discount: 0, badge: "" };

// Separate inventory IDs keep each variant independent through checkout.
export function defaultMeals(stock: number) {
  const items: Item[] = [];
  let pos = 0;
  dishes.forEach((dish) => {
    for (const v of dish.variants) {
      items.push({
        ...base,
        category: dish.category ?? base.category,
        badge: dish.badge ?? base.badge,
        id: v.id,
        name: dish.name,
        description: dish.description,
        price: v.price * 100,
        image: dish.image ?? "/food/" + dish.id + ".webp",
        position: pos++,
        veg: v.veg,
        egg: !!v.egg,
        variant: v.variant,
        curry: v.curry ?? dish.variants.length > 1,
        addon: false,
        stock,
      });
    }
  });
  return items;
}

// A new deployment can show the published dishes without simulating a database.
export function closedCatalog(): Catalog {
  return {
    config: { ...emptyConfig, open: false, cash: false, online: false },
    items: defaultMeals(0),
    categories: [...categories],
    demo: false,
  };
}

export async function installMenu(t: Tx, demo: boolean) {
  for (const item of defaultMeals(demo ? 48 : 0)) {
    const stock = demo ? item.stock : item.id === "kaju" ? 100 : 1000;
    setItem(t, { ...item, stock });
  }
  if (!(await t.get<Item>("addons/item9"))) {
    setItem(t, {
      ...base,
      id: "item9",
      name: "Extra Parotta",
      price: 2000,
      description: extraDescription,
      image: "/food/parotta.webp",
      position: 10,
      veg: true,
      addon: true,
      enabled: demo,
      stock: demo ? 40 : 0,
    });
  }
  t.put("settings/menu_version", { version: 18 });
}

export async function syncMenu(t: Tx) {
  const version =
    (await t.get<{ version: number }>("settings/menu_version"))?.version ?? 0;
  if (version >= 18) return;
  for (const item of defaultMeals(0)) {
    const existing = await t.get<Item>("menu_items/" + item.id);
    const target = item.id === "kaju" ? 100 : 1000;
    if (!existing) setItem(t, { ...item, stock: target });
    else
      setItem(t, {
        ...existing,
        name: item.name,
        description: item.description,
        category: item.category,
        price: item.price,
        image: item.image,
        badge: item.badge || existing.badge,
        veg: item.veg,
        egg: item.egg,
        variant: item.variant,
        curry: item.curry,
        position: item.position,
        enabled: true,
        stock: existing.stock === 0 ? target : existing.stock,
      });
  }
  for (const retiredId of ["killi-veg", "kuthu-veg"]) {
    const retired = await t.get<Item>("menu_items/" + retiredId);
    if (retired && retired.enabled) {
      setItem(t, { ...retired, enabled: false });
    }
  }
  const extra = await t.get<Item>("addons/item9");
  if (extra && extra.enabled && extra.stock === 0) {
    setItem(t, { ...extra, enabled: false });
  }
  categories.forEach((name, position) =>
    t.put("categories/" + position, { name, position }),
  );
  const store = await t.get<Config>("settings/store");
  if (store) {
    const next = {
      ...store,
      location: store.location || emptyConfig.location,
      contact: store.contact || emptyConfig.contact,
    };
    if (next.location !== store.location || next.contact !== store.contact)
      t.put("settings/store", next);
  }
  t.put("settings/menu_version", { version: 18 });
}

export async function initializeStall(t: Tx) {
  t.put("settings/store", emptyConfig);
  await installMenu(t, false);
  categories.forEach((name, position) =>
    t.put("categories/" + position, { name, position }),
  );
}
