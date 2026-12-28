import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Order, Staff } from "../src/model.js";
import type { Db } from "./store.js";
import { Problem, check, updateOrder } from "./orders.js";
import { razorpayConfig, razorpayEnabled } from "./paymentConfig.js";
import * as v from "./validation.js";

type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  status?: string;
};
type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
};

function auth() {
  const { keyId, keySecret } = razorpayConfig();
  check(
    keyId && keySecret,
    "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
    503,
  );
  return {
    keyId,
    authorization:
      "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
  };
}

function safeSignature(expected: string, received: string) {
  if (!/^[a-f\d]{64}$/i.test(received)) return false;
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(received, "hex"),
  );
}

export const razorpayTransport = {
  async createOrder(amount: number, receipt: string): Promise<RazorpayOrder> {
    const { authorization } = auth();
    let response: Response;
    try {
      response = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount,
          currency: "INR",
          receipt,
          payment_capture: 1,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Problem(
        "Razorpay is unavailable. Check the payment before retrying.",
        502,
      );
    }
    const data = (await response.json().catch(() => ({}))) as RazorpayOrder & {
      error?: { description?: string };
    };
    check(
      response.ok && data.id,
      data.error?.description || "Unable to create Razorpay order.",
      response.status || 502,
    );
    return data;
  },

  async getPayment(id: string): Promise<RazorpayPayment> {
    const { authorization } = auth();
    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(id)}`,
        {
          headers: { Authorization: authorization },
          signal: AbortSignal.timeout(15000),
        },
      );
    } catch {
      throw new Problem(
        "Razorpay is unavailable. Check the payment before retrying.",
        502,
      );
    }
    const data = (await response
      .json()
      .catch(() => ({}))) as RazorpayPayment & {
      error?: { description?: string };
    };
    check(
      response.ok && data.id,
      data.error?.description || "Unable to fetch Razorpay payment status.",
      response.status || 502,
    );
    return data;
  },

  async getOrderPayments(id: string): Promise<RazorpayPayment[]> {
    const { authorization } = auth();
    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(id)}/payments`,
        {
          headers: { Authorization: authorization },
          signal: AbortSignal.timeout(15000),
        },
      );
    } catch {
      throw new Problem(
        "Razorpay is unavailable. Check the payment before retrying.",
        502,
      );
    }
    const data = (await response.json().catch(() => ({}))) as {
      items?: RazorpayPayment[];
      error?: { description?: string };
    };
    check(
      response.ok && Array.isArray(data.items),
      data.error?.description || "Unable to fetch Razorpay order payments.",
      response.status || 502,
    );
    return data.items;
  },
};

function canAccess(staff?: Staff) {
  return (
    !!staff?.active && (staff.role === "admin" || staff.role === "cashier")
  );
}

export async function razorpayGateway(
  db: Db,
  action: "create" | "verify" | "counterCreate" | "counterVerify",
  input: unknown,
  staff?: Staff,
) {
  check(razorpayEnabled(db), "Razorpay is not configured.", 503);
  const counter = action.startsWith("counter");
  if (counter)
    check(canAccess(staff), "Cashier or administrator access required.", 403);
  const body = v.razorpay.parse(input);
  const [order, saved] = await Promise.all([
    db.get<Order>("orders/" + body.id),
    db.get<{ key: string }>("keys/" + body.id),
  ]);
  check(order, "Order not found.", 404);
  if (!counter)
    check(body.key && body.key === saved?.key, "Order not found.", 404);
  check(order.method === "razorpay", "Order does not use Razorpay.");
  if (order.orderId)
    return {
      confirmed: true,
      orderId: order.orderId,
      reference: order.reference || order.gateway,
    };
  check(order.stage === "Pending payment", "Order can no longer be confirmed.");

  if (action === "create" || action === "counterCreate") {
    const created = await razorpayTransport.createOrder(
      order.total,
      `${order.id}_${randomUUID().replaceAll("-", "").slice(0, 10)}`.slice(
        0,
        40,
      ),
    );
    check(
      created.currency === "INR" && created.amount === order.total,
      "Razorpay returned an incorrect order amount.",
      502,
    );
    await db.tx(async (t) => {
      const current = await t.get<Order>("orders/" + order.id);
      check(
        current && current.stage === "Pending payment" && !current.orderId,
        "Order can no longer be paid.",
      );
      t.put("orders/" + order.id, {
        ...current,
        gateway: created.id,
        gatewayUrl: "",
      });
      t.put("razorpay_orders/" + created.id, {
        order: order.id,
        total: order.total,
      });
    });
    return {
      key_id: razorpayConfig().keyId,
      order_id: created.id,
      amount: created.amount,
      currency: created.currency,
    };
  }

  if (
    (action === "counterVerify" || action === "verify") &&
    !body.razorpay_payment_id
  ) {
    if (!counter)
      check(body.key && body.key === saved?.key, "Order not found.", 404);
    check(order.gateway, "No Razorpay order has been started.");
    const payments = await razorpayTransport.getOrderPayments(order.gateway);
    const payment = payments.find(
      (item) =>
        item.order_id === order.gateway &&
        item.status === "captured" &&
        item.amount === order.total &&
        item.currency === "INR",
    );
    if (!payment)
      return { confirmed: false, status: payments[0]?.status || "pending" };
    await confirm(db, order, order.gateway, payment.id);
    const done = await db.get<Order>("orders/" + order.id);
    return { confirmed: true, orderId: done?.orderId, reference: payment.id };
  }

  const gatewayOrderId = body.razorpay_order_id;
  const paymentId = body.razorpay_payment_id;
  const signature = body.razorpay_signature;
  check(
    gatewayOrderId && paymentId && signature,
    "Razorpay payment details are missing.",
  );
  const attempt = await db.get<{ order: string; total: number }>(
    "razorpay_orders/" + gatewayOrderId,
  );
  check(
    attempt?.order === order.id && attempt.total === order.total,
    "Razorpay order mismatch.",
    401,
  );
  const { keySecret } = razorpayConfig();
  const expected = createHmac("sha256", keySecret)
    .update(`${gatewayOrderId}|${paymentId}`)
    .digest("hex");
  check(
    safeSignature(expected, signature),
    "Invalid Razorpay payment signature.",
    401,
  );
  const payment = await razorpayTransport.getPayment(paymentId);
  check(
    payment.order_id === gatewayOrderId &&
      payment.amount === order.total &&
      payment.currency === "INR",
    "Razorpay payment does not match this order.",
    409,
  );
  if (payment.status !== "captured") {
    return { confirmed: false, status: payment.status };
  }
  await confirm(db, order, gatewayOrderId, payment.id);
  const done = await db.get<Order>("orders/" + order.id);
  return { confirmed: true, orderId: done?.orderId, reference: payment.id };
}

async function confirm(
  db: Db,
  order: Order,
  gatewayOrderId: string,
  paymentId: string,
) {
  if (order.orderId) return;
  if (order.stage !== "Pending payment" || order.method !== "razorpay") return;
  await updateOrder(
    db,
    { id: order.id, op: "approve" },
    Date.now(),
    { id: "razorpay", email: "Razorpay", active: true, role: "cashier" },
    { gateway: gatewayOrderId, reference: paymentId },
  );
}

export function verifyRazorpayWebhook(rawBody: string, signature: string) {
  const { webhookSecret } = razorpayConfig();
  check(webhookSecret, "Razorpay webhook secret is not configured.", 503);
  const expected = createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");
  check(
    safeSignature(expected, signature),
    "Invalid Razorpay webhook signature.",
    401,
  );
}

export async function handleRazorpayWebhook(
  db: Db,
  rawBody: string,
  signature: string,
) {
  verifyRazorpayWebhook(rawBody, signature);
  const event = JSON.parse(rawBody) as {
    event?: string;
    payload?: { payment?: { entity?: RazorpayPayment } };
  };
  if (event.event !== "payment.captured") return { ok: true, ignored: true };
  const payment = event.payload?.payment?.entity;
  if (!payment?.id || !payment.order_id) return { ok: true, ignored: true };
  const attempt = await db.get<{ order: string; total: number }>(
    "razorpay_orders/" + payment.order_id,
  );
  if (
    !attempt ||
    attempt.total !== payment.amount ||
    payment.currency !== "INR" ||
    payment.status !== "captured"
  )
    return { ok: true, ignored: true };
  const order = await db.get<Order>("orders/" + attempt.order);
  if (!order || order.method !== "razorpay") return { ok: true, ignored: true };
  await confirm(db, order, payment.order_id, payment.id);
  const done = await db.get<Order>("orders/" + order.id);
  return { ok: true, orderId: done?.orderId, reference: done?.reference };
}
