import { randomUUID, randomInt } from "node:crypto";
import type { Config, Hold, Item, Line, Order, Staff } from "../src/model.js";
import { menuCategory, receiptNumber, itemLabel, unit } from "../src/model.js";
import type { Tx, Db, Read } from "./store.js";
import { gatewayEnabled, razorpayEnabled } from "./paymentConfig.js";
import * as v from "./validation.js";

export class Problem extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function check(
  value: unknown,
  message: string,
  status = 409,
): asserts value {
  if (!value) throw new Problem(message, status);
}
export const itemPath = (id: string, addon: boolean) =>
  (addon ? "addons/" : "menu_items/") + id;
type Booking = Hold & { order?: string; walkIn?: boolean };
function canSell(actor?: Staff) {
  return actor?.active && (actor.role === "admin" || actor.role === "cashier");
}
export const readConfig = async (t: Read) => {
  const s = await t.get<Config>("settings/store");
  check(s, "Stall setup is incomplete.", 503);
  return { ...s, offlineOpen: s.offlineOpen ?? true };
};
export function signal(t: Tx, topic = "store") {
  t.put("signals/" + topic, { revision: randomUUID() });
}
export function audit(
  t: Tx,
  actor: string,
  action: string,
  detail: string,
  created: number,
) {
  const id = randomUUID();
  t.put("audit_logs/" + id, { actor, action, detail, id, created });
  signal(t, "staff");
}
export function setItem(t: Tx, item: Item) {
  t.put(itemPath(item.id, item.addon), item);
  t.put("inventory/" + item.id, { id: item.id, stock: item.stock });
}
function record(t: Tx, o: Order, actor: string, event: string) {
  const id = randomUUID();
  t.put("orders/" + o.id, o);
  t.put("payments/" + o.id, {
    order: o.id,
    ...(o.orderId && { orderId: o.orderId }),
    method: o.method,
    amount: o.total,
    status: o.payment,
    reference: o.reference,
    paidAt: o.paidAt,
  });
  t.put("order_events/" + id, {
    id,
    order: o.id,
    actor,
    event,
    stage: o.stage,
    payment: o.payment,
    created: o.updated,
  });
  audit(t, actor, event, receiptNumber(o), o.updated);
  signal(t, "receipt_" + o.id);
}

// Both counters and the records they identify are written in the same transaction.
// Keep the original LP sequence for existing receipts, including unpaid ones.
async function nextNumber(t: Tx, prefix: "PAY" | "LP") {
  const path = prefix === "LP" ? "settings/sequence" : "settings/checkouts";
  const counter = await t.get<{ n: number }>(path);
  let n = counter?.n ?? 0;
  check(Number.isSafeInteger(n) && n >= 0, "Invalid receipt counter.", 503);
  while (n < Number.MAX_SAFE_INTEGER) {
    const seq = String(++n).padStart(4, "0");
    const id = prefix + seq;
    const legacy = prefix + "-" + seq;
    if ((await t.get("orders/" + id)) || (await t.get("orders/" + legacy)))
      continue;
    if (
      prefix === "LP" &&
      ((await t.get("order_ids/" + id)) || (await t.get("order_ids/" + legacy)))
    )
      continue;
    t.put(path, { n });
    return id;
  }
  throw new Problem("Receipt counter exhausted.", 503);
}
export async function checkoutId(db: Read, reference: string) {
  const legacy = reference.replace(/^(LP|PAY)(\d+)$/, "$1-$2");
  if (reference.startsWith("LP")) {
    const link =
      (await db.get<{ order: string }>("order_ids/" + reference)) ??
      (legacy !== reference
        ? await db.get<{ order: string }>("order_ids/" + legacy)
        : undefined);
    if (link?.order) return link.order;
  }
  if (await db.get("orders/" + reference)) return reference;
  if (legacy !== reference && (await db.get("orders/" + legacy))) return legacy;
  return reference;
}
async function restock(t: Tx, lines: Line[]) {
  await Promise.all(
    lines.map(async (line) => {
      const i = await t.get<Item>(itemPath(line.id, line.addon));
      if (i) setItem(t, { ...i, stock: i.stock + line.qty });
    }),
  );
}
export async function reserve(
  db: Db,
  input: unknown,
  now: number,
  actor?: Staff,
) {
  const walkIn = !!actor;
  check(!walkIn || canSell(actor), "Cashier access required.", 403);
  const b = v.reserve.parse(input);
  const items = b.items;
  return db.tx(async (t) => {
    const prior = await t.get<Booking>("holds/" + b.key);
    check(
      !(await t.get("receipts/" + b.key)),
      "This checkout was already submitted.",
    );
    if (prior) {
      check(
        !!prior.walkIn === walkIn &&
          prior.lines.length === items.length &&
          items.every(
            (i, k) =>
              i.id === prior.lines[k].id && i.qty === prior.lines[k].qty,
          ) &&
          prior.total === b.total,
        "Checkout details changed. Please start again.",
      );
      check(
        !prior.order && prior.expires > now,
        "This checkout has ended. Reopen your cart.",
      );
      return prior;
    }
    const s = await readConfig(t);
    check(
      walkIn ? s.offlineOpen : s.open,
      walkIn ? "Offline orders are paused." : "Online orders are paused.",
    );
    const expires = now + 600000;
    check(
      new Set(items.map((i) => i.id)).size === items.length,
      "Duplicate item",
    );
    check(
      items.reduce((sum, i) => sum + i.qty, 0) <= s.maxQty,
      "Order limit is " + s.maxQty + " items.",
    );
    const lines: Line[] = await Promise.all(
      items.map(async ({ id, qty }) => {
        const item =
          (await t.get<Item>(itemPath(id, false))) ??
          (await t.get<Item>(itemPath(id, true)));
        check(
          item?.enabled && menuCategory(item.category),
          "An item is no longer available.",
        );
        check(
          item.stock >= qty,
          item.stock
            ? "Please reduce the quantity of " + itemLabel(item) + "."
            : itemLabel(item) + " is sold out.",
        );
        return {
          id,
          qty,
          name: itemLabel(item),
          price: unit(item),
          addon: item.addon,
        };
      }),
    );
    check(
      lines.some((l) => !l.addon),
      "Add a menu item first.",
    );
    const total = lines.reduce((sum, i) => sum + i.price * i.qty, 0);
    check(total === b.total, "Prices changed. Please review your cart.");
    const hold: Booking = {
      ...(walkIn && { walkIn }),
      lines,
      id: b.key,
      total,
      expires,
    };
    t.put("holds/" + b.key, hold);
    signal(t);
    return hold;
  });
}
export async function release(db: Db, key: string, now: number, force = false) {
  return db.tx(async (t) => {
    const hold = await t.get<Booking>("holds/" + key);
    if (!hold || (!force && hold.expires > now) || (force && hold.order))
      return;
    if (hold.order) {
      const order = await t.get<Order>("orders/" + hold.order);
      if (!order || order.payment === "Paid" || order.payment === "Refunded")
        return;
      if (order.method === "cash") {
        order.stage = "Cancelled";
        order.payment = "Failed";
      }
      order.updated = now;
      record(t, order, "system", "Reservation expired");
    }
    t.remove("holds/" + key);
    signal(t);
  });
}
export async function expire(db: Db, now: number) {
  const due = await db.list<Booking>("holds", ["expires", "<=", now], 30);
  for (const h of due) await release(db, h.id, now);
}
export async function place(
  db: Db,
  input: unknown,
  now: number,
  actor?: Staff,
) {
  const b = v.place.parse(input);
  check(!b.walkIn || canSell(actor), "Staff only.", 403);
  return db.tx(async (t) => {
    const prior = await t.get<{ order: string }>("receipts/" + b.key);
    if (prior) {
      const existing = await t.get<Order>("orders/" + prior.order);
      check(
        existing,
        "Unable to load this receipt. Please ask staff for help.",
        503,
      );
      return existing;
    }
    const [s, h] = await Promise.all([
      readConfig(t),
      t.get<Booking>("holds/" + b.key),
    ]);
    check(
      h && !h.order && h.expires > now,
      "Checkout expired. Please review your cart.",
    );
    check(!h.walkIn || b.walkIn, "This is a counter order.", 403);
    check(
      b.walkIn ? s.offlineOpen : s.open,
      b.walkIn ? "Offline orders are paused." : "Online orders are paused.",
    );
    if (b.walkIn) {
      check(
        (b.method === "cash" || b.method === "upi") && s[b.method],
        "Offline orders only accept Cash at stall or UPI.",
      );
    } else {
      check(
        (b.method === "online" && s.online && gatewayEnabled(db)) ||
          (b.method === "razorpay" && s.razorpay && razorpayEnabled(db)) ||
          (b.method === "upi" && s.upi) ||
          (b.method === "cash" && s.cash),
        "Online orders only accept PayU, Razorpay, UPI QR, or Cash at stall when configured.",
      );
    }
    check(!s.pickupRequired || b.pickup, "Choose a pickup time.");
    const id = await nextNumber(t, "PAY");
    const upi = b.method === "upi";
    const instantCounterPayment = b.walkIn && b.method === "cash";
    if (upi) {
      check(
        /^[a-zA-Z0-9]{6,35}$/.test(b.reference),
        "Enter the transaction reference from your UPI app.",
      );
      const ref = "upi_references/" + b.reference.toUpperCase();
      check(!(await t.get(ref)), "That reference has already been submitted.");
      t.put(ref, { order: id });
      if (b.proof) t.put("proofs/" + id, { image: b.proof });
    }
    const expires = b.method === "cash" && !instantCounterPayment ? now + 1800000 : 0;
    const o: Order = {
      id,
      name: b.name,
      mobile: b.mobile,
      pickup: b.pickup,
      instructions: b.instructions,
      total: h.total,
      lines: h.lines,
      method: b.method,
      proof: upi && !!b.proof,
      reference: upi ? b.reference : "",
      stage: instantCounterPayment ? "Confirmed" : "Pending payment",
      payment: instantCounterPayment ? "Paid" : upi ? "Under verification" : "Pending",
      created: now,
      updated: now,
      paidAt: instantCounterPayment ? now : 0,
      refundedAt: 0,
      collection: "",
      walkIn: b.walkIn,
      expiresAt: expires,
    };
    if (instantCounterPayment) {
      for (const line of h.lines) {
        const item = await t.get<Item>(itemPath(line.id, line.addon));
        check(
          item && item.stock >= line.qty,
          item?.stock
            ? "Please reduce the quantity of " + line.name + "."
            : line.name + " is sold out.",
        );
        setItem(t, { ...item, stock: item.stock - line.qty });
      }
      o.orderId = await nextNumber(t, "LP");
      t.put("order_ids/" + o.orderId, { order: id });
      o.collection = String(randomInt(10000000, 100000000));
    }
    if (expires) t.put("holds/" + b.key, { ...h, order: id, expires });
    else t.remove("holds/" + b.key);
    t.put("receipts/" + b.key, { order: id });
    t.put("keys/" + id, { key: b.key });
    h.lines.forEach((line) =>
      t.put("order_items/" + id + "_" + line.id, { ...line, order: id }),
    );
    record(
      t,
      o,
      b.walkIn ? actor!.email : "guest",
      instantCounterPayment
        ? (b.method === "cash" ? "Cash" : "UPI") + " received at counter; order confirmed"
        : "Order placed",
    );
    return o;
  });
}

export async function counterOrder(
  db: Db,
  input: unknown,
  now: number,
  actor?: Staff,
) {
  const b = v.counterOrder.parse(input);
  check(canSell(actor), "Cashier or administrator access required.", 403);
  return db.tx(async (t) => {
    const prior = await t.get<{ order: string }>("receipts/" + b.key);
    if (prior) {
      const existing = await t.get<Order>("orders/" + prior.order);
      check(existing, "Unable to load this receipt. Please ask staff for help.", 503);
      return existing;
    }
    const s = await readConfig(t);
    check(s.offlineOpen, "Offline orders are paused.");
    check(s[b.method], b.method === "cash" ? "Cash is disabled." : "UPI is disabled.");
    if (b.method === "upi") {
      check(s.upiId || s.qr, "Configure a merchant UPI ID or QR first.");
    }
    check(
      new Set(b.items.map((item) => item.id)).size === b.items.length,
      "Duplicate item.",
    );
    check(
      b.items.reduce((sum, item) => sum + item.qty, 0) <= s.maxQty,
      "Order limit is " + s.maxQty + " items.",
    );
    const lines: Line[] = await Promise.all(
      b.items.map(async ({ id, qty }) => {
        const item =
          (await t.get<Item>(itemPath(id, false))) ??
          (await t.get<Item>(itemPath(id, true)));
        check(item?.enabled && menuCategory(item.category), "An item is no longer available.");
        check(
          item.stock >= qty,
          item.stock
            ? "Please reduce the quantity of " + itemLabel(item) + "."
            : itemLabel(item) + " is sold out.",
        );
        return {
          id,
          qty,
          name: itemLabel(item),
          price: unit(item),
          addon: item.addon,
        };
      }),
    );
    check(lines.some((line) => !line.addon), "Add a menu item first.");
    const total = lines.reduce((sum, line) => sum + line.price * line.qty, 0);
    check(total === b.total, "Prices changed. Please review your cart.");
    for (const line of lines) {
      const item = await t.get<Item>(itemPath(line.id, line.addon));
      check(item, "An item is no longer available.");
      setItem(t, { ...item, stock: item.stock - line.qty });
    }
    const id = await nextNumber(t, "PAY");
    const orderId = await nextNumber(t, "LP");
    const order: Order = {
      id,
      orderId,
      name: "Walk-in",
      mobile: "",
      pickup: "",
      instructions: "",
      total,
      lines,
      method: b.method,
      reference: "",
      proof: false,
      payment: "Paid",
      stage: "Completed",
      created: now,
      updated: now,
      paidAt: now,
      refundedAt: 0,
      collection: String(randomInt(10000000, 100000000)),
      walkIn: true,
      expiresAt: 0,
    };
    t.put("order_ids/" + orderId, { order: id });
    t.put("receipts/" + b.key, { order: id });
    t.put("keys/" + id, { key: b.key });
    for (const line of lines)
      t.put("order_items/" + id + "_" + line.id, { ...line, order: id });
    record(
      t,
      order,
      actor!.email,
      b.method === "cash"
        ? "Cash received at counter; order completed"
        : "UPI transfer recorded at counter; order completed",
    );
    signal(t);
    return order;
  });
}

export async function counterCashOrder(
  db: Db,
  input: unknown,
  now: number,
  actor?: Staff,
) {
  return counterOrder(
    db,
    { ...(input as object), method: "cash" },
    now,
    actor,
  );
}

export async function updateOrder(
  db: Db,
  input: unknown,
  now: number,
  actor: Staff,
  verifiedGateway?: { gateway: string; reference: string },
) {
  const { id: reference, op, code } = v.change.parse(input);
  const kitchen = ["start", "ready", "complete", "collect"].includes(op);
  check(
    actor.active && (actor.role !== "kitchen" || kitchen),
    "Access denied.",
    403,
  );
  return db.tx(async (t) => {
    const id = await checkoutId(t, reference);
    const order = await t.get<Order>("orders/" + id);
    check(order, "Order not found.", 404);
    const o = { ...order, updated: now };
    const key = (await t.get<{ key: string }>("keys/" + id))?.key;
    check(key, "This receipt needs review before updating it.", 409);
    if (verifiedGateway) {
      check(
        (o.method === "online" || o.method === "razorpay") &&
          o.gateway === verifiedGateway.gateway,
        "Gateway mismatch.",
      );
      if (o.payment === "Paid" && o.reference === verifiedGateway.reference)
        return order;
      o.reference = verifiedGateway.reference;
    }
    if (op === "approve") {
      if (
        o.payment === "Paid" &&
        o.method !== "online" &&
        o.method !== "razorpay"
      )
        return order;
      check(
        o.stage === "Pending payment" &&
          ((o.method !== "online" && o.method !== "razorpay") ||
            verifiedGateway),
        "Cannot verify this payment.",
      );
      check(o.method !== "cash" || o.expiresAt > now, "Cash order expired.");
      for (const line of o.lines) {
        const item = await t.get<Item>(itemPath(line.id, line.addon));
        check(
          item && item.stock >= line.qty,
          item?.stock
            ? "Please reduce the quantity of " + line.name + "."
            : line.name + " is sold out.",
        );
        setItem(t, { ...item, stock: item.stock - line.qty });
      }
      if (id.startsWith("PAY")) {
        o.orderId = await nextNumber(t, "LP");
        t.put("order_ids/" + o.orderId, { order: id });
      } else {
        o.orderId = id;
      }
      o.collection ||= String(randomInt(10000000, 100000000));
      o.payment = "Paid";
      o.stage = "Confirmed";
      o.paidAt = now;
    } else if (op === "reject" || op === "cancel" || op === "refund") {
      if (op === "refund") {
        check(
          actor.role === "admin" && o.payment === "Paid",
          "Only an administrator can record a paid refund.",
        );
        o.payment = "Refunded";
        o.refundedAt = now;
        t.put("refunds/" + id, {
          order: id,
          amount: o.total,
          created: now,
          actor: actor.email,
        });
        if (o.stage === "Confirmed") await restock(t, o.lines);
      } else {
        check(
          o.stage === "Pending payment",
          "Only unpaid orders can be cancelled. Record a refund for paid orders.",
        );
        o.payment = "Failed";
      }
      if (o.stage !== "Completed") o.stage = "Cancelled";
    } else {
      const next = {
        start: ["Confirmed", "Preparing"],
        ready: ["Preparing", "Ready for pickup"],
        complete: ["Ready for pickup", "Completed"],
        collect: ["Ready for pickup", "Completed"],
      } as const;
      const [from, to] = next[op];
      check(
        o.stage === from && o.payment === "Paid",
        "Order must be " + from.toLowerCase() + " and paid.",
      );
      if (to === "Completed")
        check(
          o.collection && code === o.collection,
          "Invalid collection code.",
          403,
        );
      o.stage = to;
    }
    if (!kitchen) {
      t.remove("holds/" + key);
      signal(t);
    }
    record(t, o, actor.email, op);
    return o;
  });
}
