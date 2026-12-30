import { Banknote, ShoppingBag } from "lucide-react";
import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Modal, Notice, Qty } from "./ui";
import { api, csv, useTask } from "./client";
import { isOfflineError, queueOfflineOrder } from "./offline";
import {
  dateIST,
  foodSubtotal,
  itemLabel,
  money,
  unit,
  type Basket,
  type Board,
  type Order,
} from "./model";

export function Counter({
  data,
  orders,
  cart,
  change,
  clear,
  refresh,
  complete,
}: {
  data: Board;
  orders: Order[];
  cart: Basket;
  change: (id: string, n: number) => void;
  clear: () => void;
  refresh: () => Promise<void>;
  complete: (order: Order) => void;
}) {
  const key = useRef(crypto.randomUUID());
  const [placing, setPlacing] = useState(false);
  const [method, setMethod] = useState<"cash" | "upi">(() =>
    data.config.cash ? "cash" : "upi",
  );
  const { busy, error, run } = useTask();
  const today = dateIST(Date.now());
  const paid = orders.filter(
    (o) => o.payment === "Paid" && dateIST(o.paidAt) === today,
  );
  const stats = [
    ["Sales today", money(paid.reduce((sum, o) => sum + o.total, 0))],
    ["Paid today", paid.length],
    [
      "Awaiting payment",
      orders.filter((o) => o.stage === "Pending payment").length,
    ],
    [
      "Ready for pickup",
      orders.filter((o) => o.stage === "Ready for pickup").length,
    ],
  ];
  const food = data.items.filter((i) => !i.addon && i.enabled);
  const selectedItems = food.filter((item) => cart[item.id] > 0);
  const hasMainDish = selectedItems.some((item) => !item.addon);
  const qty = Object.values(cart).reduce((sum, n) => sum + n, 0);
  const total = foodSubtotal(data.items, cart);
  const offlineOpen = data.config.offlineOpen;
  const payment = data.config.cash || data.config.upi;
  function placeOrder(paymentMethod: "cash" | "upi") {
    if (!offlineOpen || !data.config[paymentMethod] || !total || !hasMainDish || busy) return;
    const payload = {
      key: key.current,
      method: paymentMethod,
      items: food
        .filter((item) => cart[item.id] > 0)
        .map((item) => ({
          id: item.id,
          qty: cart[item.id],
        })),
      total,
    };
    void run(async () => {
      let order: Order;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        order = queueOfflineOrder({ ...payload, catalogItems: data.items });
      } else {
        try {
          order = await api<Order>("counterOrder", payload);
        } catch (e) {
          if (!isOfflineError(e)) throw e;
          order = queueOfflineOrder({ ...payload, catalogItems: data.items });
        }
      }
      setPlacing(false);
      key.current = crypto.randomUUID();
      clear();
      complete(order);
      void refresh();
    });
  }
  return (
    <section className="counter stack no-print" aria-label="Counter sales">
      <div className="metrics">
        {stats.map(([title, value]) => (
          <div className="panel" key={title}>
            <small>{title}</small>
            <h3>{value}</h3>
          </div>
        ))}
      </div>
      <div className="panel stack">
        <div className="row flex-wrap">
          <h3>New counter order</h3>
          <small>
            Offline orders · {offlineOpen ? "Open" : "Paused"} · Online orders ·{" "}
            {data.config.open ? "Open" : "Paused"}
          </small>
        </div>
        <div className="counter-menu">
          {food.map((i) => {
            const count = cart[i.id] || 0;
            return (
              <div className="counter-item" key={i.id}>
                <img src={i.image || "/mark.svg"} alt="" />
                <div>
                  <b>{itemLabel(i)}</b>
                  <small>
                    {i.addon ? "Add-on · " : ""}
                    {money(unit(i))} · {i.stock} left
                  </small>
                </div>
                {i.stock || count ? (
                  <Qty
                    name={itemLabel(i)}
                    max={Math.min(i.stock, data.config.maxQty - qty + count)}
                    count={count}
                    change={(n) => change(i.id, n)}
                  />
                ) : (
                  <small>Sold out</small>
                )}
              </div>
            );
          })}
        </div>
        {!food.length && <p>No food items are enabled.</p>}
        {!offlineOpen && (
          <p className="warning">
            Offline orders are paused. Enable Offline orders in Website settings
            or Overview before selling at the counter.
          </p>
        )}
        {!payment && (
          <p className="warning">
            Enable Cash at stall or UPI QR in Website settings before selling
            offline.
          </p>
        )}
        <Notice error={error} />
        <div className="toolbar counter-total">
          {qty > 0 && (
            <button className="link" onClick={clear}>
              Clear
            </button>
          )}
          {payment && (
            <button
              className="primary"
              disabled={!offlineOpen || !total || !hasMainDish || busy}
              onClick={() => {
                setMethod(data.config.cash ? "cash" : "upi");
                setPlacing(true);
              }}
            >
              <ShoppingBag size={18} />
              Place order · {money(total)}
            </button>
          )}
        </div>
      </div>
      <h3>Counter orders</h3>
      {placing && (
        <Modal title="Place order" close={() => setPlacing(false)}>
          <div className="stack">
            <p>Choose the payment method · {money(total)}</p>
            <div className="choices">
              {data.config.cash && (
                <button
                  type="button"
                  aria-pressed={method === "cash"}
                  className={method === "cash" ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => setMethod("cash")}
                >
                  Cash
                </button>
              )}
              {data.config.upi && (
                <button
                  type="button"
                  aria-pressed={method === "upi"}
                  className={method === "upi" ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => setMethod("upi")}
                >
                  UPI
                </button>
              )}
            </div>
            {method === "cash" && data.config.cash && (
              <div className="stack">
                <p>Click only after receiving the cash from the customer.</p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => placeOrder("cash")}
                >
                  {busy ? "Confirming cash…" : "Confirm cash received"}
                </button>
              </div>
            )}
            {method === "upi" && data.config.upi && (
              <div className="stack">
                {data.demo ? (
                  <p className="warning">Demo only · do not send money.</p>
                ) : data.config.qr ? (
                  <div className="qr">
                    <img width={188} src={data.config.qr} alt="Merchant UPI QR" />
                    <b>{money(total)}</b>
                  </div>
                ) : data.config.upiId ? (
                  <div className="qr">
                    <QRCodeSVG
                      size={180}
                      value={
                        "upi://pay?" +
                        new URLSearchParams({
                          pa: data.config.upiId,
                          pn: "LIVE PAROTTA",
                          am: (total / 100).toFixed(2),
                          cu: "INR",
                        }).toString()
                      }
                    />
                    <b>{money(total)} · {data.config.upiId}</b>
                  </div>
                ) : (
                  <p className="warning">Configure the merchant UPI ID or QR in Website settings.</p>
                )}
                {!data.demo && <p>Verify the transfer in the merchant UPI account before confirming.</p>}
                <button
                  type="button"
                  className="primary"
                  disabled={busy || (!data.config.upiId && !data.config.qr)}
                  onClick={() => placeOrder("upi")}
                >
                  {busy ? "Confirming payment…" : "Confirm Payment"}
                </button>
              </div>
            )}
            <Notice error={error} />
          </div>
        </Modal>
      )}
    </section>
  );
}

export function PaymentStatus({
  data,
  enable,
  busy,
}: {
  data: Board;
  enable: (provider: "payu" | "razorpay") => void;
  busy: boolean;
}) {
  const admin = data.me.role === "admin";
  const [range, setRange] = useState<"today" | "3days" | "all">("all");
  const now = Date.now();
  const today = dateIST(now);
  const threeDaysAgo = dateIST(now - 2 * 86400000);
  const inRange = (ts: number) => {
    if (!ts) return false;
    if (range === "all") return true;
    const d = dateIST(ts);
    return range === "today" ? d === today : d >= threeDaysAgo && d <= today;
  };
  const orders = data.orders.filter((o) =>
    inRange(o.paidAt || o.refundedAt || o.created),
  );
  const paid = data.orders.filter(
    (o) => o.payment === "Paid" && inRange(o.paidAt),
  );
  const refunded = data.orders.filter(
    (o) => o.payment === "Refunded" && inRange(o.refundedAt),
  );
  const pending = orders.filter(
    (o) => o.payment === "Pending" || o.payment === "Under verification",
  );
  const sum = (list: Order[]) => list.reduce((n, o) => n + o.total, 0);

  const cashOnlinePaid = paid.filter((o) => o.method === "cash" && !o.walkIn);
  const cashOfflinePaid = paid.filter((o) => o.method === "cash" && o.walkIn);
  const upiOfflinePaid = paid.filter((o) => o.method === "upi" && o.walkIn);
  const upiOnlinePaid = paid.filter((o) => o.method === "upi" && !o.walkIn);
  const payuPaid = paid.filter((o) => o.method === "online");
  const razorpayPaid = paid.filter((o) => o.method === "razorpay");

  const cashTotal = sum(cashOnlinePaid) + sum(cashOfflinePaid);
  const upiTotal = sum(upiOfflinePaid) + sum(upiOnlinePaid);
  const gatewayTotal = sum(payuPaid) + sum(razorpayPaid);
  const grossPaid = sum(paid);
  const refundTotal = sum(refunded);
  const netCollected = grossPaid;
  const pendingTotal = sum(pending);

  const onlineChannelPaid = sum(paid.filter((o) => !o.walkIn));
  const offlineChannelPaid = sum(paid.filter((o) => o.walkIn));
  const onlineShare = grossPaid
    ? Math.round((onlineChannelPaid / grossPaid) * 100)
    : 0;

  const breakdown = [
    {
      label: "Cash · Offline Counter",
      paidList: cashOfflinePaid,
      pendingList: pending.filter((o) => o.method === "cash" && o.walkIn),
    },
    {
      label: "Cash at Stall · Online Pre-orders",
      paidList: cashOnlinePaid,
      pendingList: pending.filter((o) => o.method === "cash" && !o.walkIn),
    },
    {
      label: "UPI QR · Offline Counter",
      paidList: upiOfflinePaid,
      pendingList: pending.filter((o) => o.method === "upi" && o.walkIn),
    },
    {
      label: "UPI · Online",
      paidList: upiOnlinePaid,
      pendingList: pending.filter((o) => o.method === "upi" && !o.walkIn),
    },
    {
      label: "PayU · Online Gateway",
      paidList: payuPaid,
      pendingList: pending.filter((o) => o.method === "online"),
    },
    {
      label: "Razorpay · Online Gateway",
      paidList: razorpayPaid,
      pendingList: pending.filter((o) => o.method === "razorpay"),
    },
  ];

  return (
    <div className="stack no-print">
      <div className="row flex-wrap">
        <div className="categories" role="tablist" aria-label="Tally period">
          {(
            [
              ["today", "Today"],
              ["3days", "Last 3 days"],
              ["all", "All dates"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={range === id}
              onClick={() => setRange(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <small className="muted">
          {paid.length} paid · {pending.length} pending · {refunded.length}{" "}
          refunded
        </small>
      </div>

      <div className="metrics">
        <section className="panel">
          <small>Net collected (Paid − Refunds)</small>
          <h3>{money(netCollected)}</h3>
        </section>
        <section className="panel">
          <small>Total Cash in Box</small>
          <h3>{money(cashTotal)}</h3>
        </section>
        <section className="panel">
          <small>Total UPI in Bank</small>
          <h3>{money(upiTotal)}</h3>
        </section>
        <section className="panel">
          <small>Online Gateways + Pending</small>
          <h3>
            {money(gatewayTotal)}
            {pendingTotal > 0 && (
              <small className="block muted">
                +{money(pendingTotal)} pending
              </small>
            )}
          </h3>
        </section>
      </div>

      <section className="panel stack">
        <div className="row flex-wrap">
          <div>
            <h3>Payment Tally Breakdown</h3>
            <small>
              Online Pre-orders: <b>{money(onlineChannelPaid)}</b> ({onlineShare}
              %) · Offline Counter: <b>{money(offlineChannelPaid)}</b> (
              {grossPaid ? 100 - onlineShare : 0}%)
            </small>
          </div>
          <div className="toolbar">
            {refundTotal > 0 && (
              <span className="status">Refunds: {money(refundTotal)}</span>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() =>
                csv("payment-tally", [
                  ["Channel & Method", "Paid Orders", "Collected INR", "Pending Orders", "Pending INR"],
                  ...breakdown.map((row) => [
                    row.label,
                    row.paidList.length,
                    (sum(row.paidList) / 100).toFixed(2),
                    row.pendingList.length,
                    (sum(row.pendingList) / 100).toFixed(2),
                  ]),
                  [],
                  ["Total Cash in Box", cashTotal / 100],
                  ["Total UPI in Bank", upiTotal / 100],
                  ["Online Gateways", gatewayTotal / 100],
                  ["Refunds", refundTotal / 100],
                  ["Net Collected", netCollected / 100],
                ])
              }
            >
              Export Tally CSV
            </button>
          </div>
        </div>
        {grossPaid > 0 && (
          <div className="share-bar" aria-hidden="true">
            <span
              style={{
                width: onlineShare + "%",
                background: "var(--orange)",
              }}
            />
            <span
              style={{
                width: 100 - onlineShare + "%",
                background: "var(--ink)",
              }}
            />
          </div>
        )}
        <div className="overflow-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead>
              <tr>
                <th className="p-2">Channel &amp; Method</th>
                <th className="p-2">Paid Orders</th>
                <th className="p-2">Collected</th>
                <th className="p-2">Pending</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map((row) => (
                <tr key={row.label} className="border-t border-[#e9dfd3]">
                  <td className="p-2">
                    <b>{row.label}</b>
                  </td>
                  <td className="p-2">{row.paidList.length}</td>
                  <td className="p-2">
                    <b>{money(sum(row.paidList))}</b>
                  </td>
                  <td className="p-2 muted">
                    {row.pendingList.length
                      ? `${row.pendingList.length} (${money(sum(row.pendingList))})`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="pair">
        {[
          {
            id: "payu" as const,
            title: "PayU",
            ready: data.payuConfigured,
            active: data.config.online,
          },
          {
            id: "razorpay" as const,
            title: "Razorpay",
            ready: data.razorpayConfigured,
            active: data.config.razorpay,
          },
        ].map((provider) => (
          <section className="panel gateway-status" key={provider.id}>
            <Banknote aria-hidden="true" />
            <div>
              <b>
                {provider.title} ·{" "}
                {provider.active
                  ? "Enabled"
                  : provider.ready
                    ? "Off"
                    : "Not configured"}
              </b>
              <p>
                {provider.active
                  ? "Active for online orders."
                  : !admin
                    ? `Ask owner to enable ${provider.title}.`
                    : provider.ready
                      ? `Ready to enable for online orders.`
                      : "Server keys not set."}
              </p>
            </div>
            {admin && provider.ready && !provider.active && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => enable(provider.id)}
              >
                Enable {provider.title}
              </button>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
