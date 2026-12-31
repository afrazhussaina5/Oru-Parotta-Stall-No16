import { useState, useRef, useEffect } from "react";
import { Printer, Volume2, VolumeX } from "lucide-react";
import { Cart, Receipt, payOnline } from "./checkout";
import { Counter, PaymentStatus } from "./Counter";
import { api, csv, useTask } from "./client";
import { Modal, Notice, Qty } from "./ui";
import {
  methods,
  receiptNumber,
  normalizeReference,
  itemLabel,
  money,
  stages,
  unit,
  when,
  type Basket,
  type Order,
} from "./model";
import type { PanelProps } from "./Staff";

export function exportOrders(rows: Order[]) {
  csv("orders", [
    [
      "Order ID",
      "Payment reference",
      "Date (IST)",
      "Name",
      "Mobile",
      "Items",
      "Total INR",
      "Method",
      "Payment",
      "Status",
      "Reference",
    ],
    ...rows.map((o) => [
      o.orderId ?? (/^LP/.test(o.id) ? o.id : ""),
      o.id,
      new Date(o.created).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      o.name,
      o.mobile,
      o.lines.map((l) => l.qty + " x " + l.name).join(", "),
      o.total / 100,
      o.method,
      o.payment,
      o.stage,
      o.reference,
    ]),
  ]);
}
function play(ctx: AudioContext) {
  const tone = ctx.createOscillator(),
    gain = ctx.createGain();
  tone.frequency.value = 880;
  gain.gain.setValueAtTime(0.15, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.65);
  tone.connect(gain).connect(ctx.destination);
  tone.start();
  tone.stop(ctx.currentTime + 0.7);
}
export default function Operations({ data, page, refresh }: PanelProps) {
  const kitchen = page === "Kitchen";
  const live = page === "Live orders";
  const offline = page === "Offline orders";
  const payments = page === "Payments";
  const [method, setMethod] = useState("");
  const [channel, setChannel] = useState<"" | "online" | "offline">("");
  const [search, set] = useState("");
  const [filter, choose] = useState("");
  const [liveTab, setLiveTab] = useState<"Active" | "Ready" | "Done" | "All">(
    "Active",
  );
  const [cart, count] = useState<Basket>({});
  const [modal, open] = useState("");
  const [selected, pick] = useState("");
  const [proof, show] = useState("");
  const [now, tick] = useState(Date.now);
  const [sound, toggle] = useState(false);
  const [newAlert, setNewAlert] = useState("");
  const audio = useRef<AudioContext | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const { run, busy, error, fail } = useTask();
  const walkIns = data.orders.filter((o) => o.walkIn);
  const counterData = data;
  const changeQty = (id: string, n: number) =>
    count((current) => ({ ...current, [id]: n }));
  const active = data.orders.filter((o) =>
    ["Confirmed", "Preparing", "Ready for pickup"].includes(o.stage),
  );
  const incoming = data.orders.filter((o) =>
    ["Pending payment", "Confirmed", "Preparing", "Ready for pickup"].includes(
      o.stage,
    ),
  );
  useEffect(() => {
    if (!kitchen) return;
    const timer = setInterval(() => tick(Date.now()), 10000);
    return () => {
      clearInterval(timer);
      void audio.current?.close();
    };
  }, [kitchen]);
  useEffect(() => {
    if (!kitchen && !live) return;
    const current = new Set(incoming.map((o) => o.id));
    if (seen.current) {
      const arrived = incoming.filter((o) => !seen.current!.has(o.id));
      if (arrived.length > 0) {
        if (sound && audio.current) play(audio.current);
        setNewAlert(
          "New order: " +
            arrived
              .map((o) => receiptNumber(o) + (o.name ? " (" + o.name + ")" : ""))
              .join(", "),
        );
      }
    }
    seen.current = current;
  }, [kitchen, live, sound, incoming]);
  const query = search.trim().toLowerCase();
  const reference = normalizeReference(query);
  const liveTabs = {
    Active: (o: Order) =>
      [
        "Pending payment",
        "Confirmed",
        "Preparing",
        "Ready for pickup",
      ].includes(o.stage),
    Ready: (o: Order) => o.stage === "Ready for pickup",
    Done: (o: Order) => o.stage === "Completed" || o.stage === "Cancelled",
    All: () => true,
  } as const;
  const orders = (
    kitchen ? [...active].reverse() : offline ? walkIns : data.orders
  ).filter(
    (o) =>
      (!method || method === o.method) &&
      (!channel || (channel === "offline" ? o.walkIn : !o.walkIn)) &&
      (reference === receiptNumber(o) ||
        reference === o.id ||
        (
          o.id +
          " " +
          receiptNumber(o) +
          " " +
          (o.mobile || "") +
          " " +
          (o.name || "") +
          " " +
          (o.pickup || "") +
          " " +
          (o.reference || "")
        )
          .toLowerCase()
          .includes(query)) &&
      (live
        ? liveTabs[liveTab](o)
        : !filter || o.stage === filter || o.payment === filter),
  );
  const selectedOrder = data.orders.find((o) => o.id === selected);
  const close = () => {
    if (!busy) {
      open("");
      fail("");
    }
  };
  const change = (id: string, op: string) =>
    void run(async () => {
      if (["reject", "cancel", "refund", "approve"].includes(op)) {
        const prompt =
          op === "approve"
            ? "Confirm you verified the transfer in the merchant account or received cash for "
            : op === "refund"
              ? "Confirm you already returned the full payment outside LIVE PAROTTA for "
              : "Cancel this order and release its stock for ";
        const order = data.orders.find((o) => o.id === id);
        if (!window.confirm(prompt + (order ? receiptNumber(order) : id) + "?"))
          return;
      }
      await api(op === "reconcile" ? "reconcile" : "change", {
        id,
        op,
        code: "",
      });
      const showPaid =
        (op === "approve" || op === "reconcile") &&
        (modal === "receipt" || offline || payments);
      if (showPaid) pick(id);
      open(showPaid ? "receipt" : "");
      await refresh();
    });
  const fastReady = (o: Order) =>
    void run(async () => {
      if (o.stage === "Pending payment") {
        if (
          !window.confirm(
            "Confirm payment received and mark " +
              receiptNumber(o) +
              " ready for pickup?",
          )
        )
          return;
        await api("change", { id: o.id, op: "approve", code: "" });
        await api("change", { id: o.id, op: "start", code: "" });
        await api("change", { id: o.id, op: "ready", code: "" });
      } else if (o.stage === "Confirmed") {
        await api("change", { id: o.id, op: "start", code: "" });
        await api("change", { id: o.id, op: "ready", code: "" });
      } else if (o.stage === "Preparing") {
        await api("change", { id: o.id, op: "ready", code: "" });
      }
      setNewAlert("");
      await refresh();
    });
  const fastComplete = (o: Order) =>
    void run(async () => {
      await api("change", { id: o.id, op: "collect", code: o.collection });
      setNewAlert("");
      await refresh();
    });
  const collectOnline = (id: string) =>
    void run(async () => {
      pick(id);
      open("");
      try {
        const order = walkIns.find((o) => o.id === id);
        await payOnline({
          id,
          method: order?.method === "razorpay" ? "razorpay" : "online",
        });
      } finally {
        await refresh();
        open("receipt");
      }
    });
  const controls = (o: Order) => (
    <div className="actions">
      {o.stage === "Pending payment" && (
        <>
          {o.method === "online" || o.method === "razorpay" ? (
            <>
              {o.walkIn &&
                (o.method === "razorpay"
                  ? data.razorpayConfigured
                  : data.payuConfigured) && (
                  <button className="payu" onClick={() => collectOnline(o.id)}>
                    Pay {money(o.total)} with {methods[o.method]}
                  </button>
                )}
              {(!o.walkIn || o.gateway) &&
                (o.method === "razorpay" ? (
                  <button
                    onClick={() =>
                      void run(async () => {
                        await api("razorpayVerify", { id: o.id });
                        await refresh();
                      })
                    }
                  >
                    Check Razorpay
                  </button>
                ) : (
                  <button onClick={() => change(o.id, "reconcile")}>
                    Check PayU
                  </button>
                ))}
            </>
          ) : o.walkIn && o.method === "cash" ? null : (
            <>
              <button className="primary" onClick={() => fastReady(o)}>
                {o.method === "cash"
                  ? "Accept cash & ready"
                  : "Verify & ready"}
              </button>
              <button onClick={() => change(o.id, "approve")}>
                {o.method === "cash" ? "Confirm only" : "Verify only"}
              </button>
            </>
          )}
          <button
            className="danger"
            onClick={() =>
              change(o.id, o.method === "upi" ? "reject" : "cancel")
            }
          >
            {o.method === "upi" ? "Reject payment" : "Cancel"}
          </button>
        </>
      )}
      {(o.stage === "Confirmed" || o.stage === "Preparing") && (
        <button className="primary" onClick={() => fastReady(o)}>
          Mark ready for pickup
        </button>
      )}
      {o.stage === "Ready for pickup" && (
        <button className="primary" onClick={() => fastComplete(o)}>
          Complete order
        </button>
      )}
      {!kitchen && !offline && data.me.role === "admin" && o.payment === "Paid" && (
        <button className="danger" onClick={() => change(o.id, "refund")}>
          Record refund
        </button>
      )}
    </div>
  );
  return (
    <div className="stack">
      {offline && (
        <Counter
          data={data}
          orders={walkIns}
          cart={cart}
          change={changeQty}
          clear={() => count({})}
          refresh={refresh}
          complete={(order) => {
            count({});
            pick(order.id);
            open("receipt");
          }}
        />
      )}
      {payments && (
        <PaymentStatus
          data={data}
          busy={busy}
          enable={(provider) =>
            void run(async () => {
              const title = provider === "razorpay" ? "Razorpay" : "PayU";
              if (!window.confirm(`Enable ${title} for online orders?`)) return;
              await api(
                provider === "razorpay" ? "enableRazorpay" : "enablePayU",
              );
              await refresh();
            })
          }
        />
      )}
      {live && (
        <div
          className="categories"
          role="tablist"
          aria-label="Live order views"
        >
          {(Object.keys(liveTabs) as (keyof typeof liveTabs)[]).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={liveTab === tab}
              onClick={() => setLiveTab(tab)}
            >
              {tab} ({data.orders.filter(liveTabs[tab]).length})
            </button>
          ))}
        </div>
      )}
      <div className="toolbar">
        <input
          className="control"
          placeholder={
            kitchen ? "Search order ID" : "Order ID, name, phone or reference"
          }
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        {!live && (
          <select
            aria-label="Filter orders"
            className="control"
            value={filter}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">All statuses</option>
            {(payments
              ? ["Pending", "Under verification", "Paid", "Failed", "Refunded"]
              : kitchen
                ? stages.slice(1, 4)
                : stages
            ).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {(payments || offline) && (
          <select
            aria-label="Payment method"
            className="control"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          >
            <option value="">All methods</option>
            {Object.entries(methods).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
        {payments && (
          <select
            aria-label="Order channel"
            className="control"
            value={channel}
            onChange={(e) =>
              setChannel(e.target.value as "" | "online" | "offline")
            }
          >
            <option value="">All channels</option>
            <option value="online">Online pre-orders</option>
            <option value="offline">Offline counter</option>
          </select>
        )}
        {(kitchen || live) && (
          <button
            className="secondary"
            onClick={() => {
              if (!sound) {
                audio.current ??= new AudioContext();
                void audio.current.resume();
                play(audio.current);
              }
              toggle(!sound);
            }}
          >
            {sound ? <Volume2 /> : <VolumeX />}Sound {sound ? "on" : "off"}
          </button>
        )}
        {!kitchen && (
          <button className="secondary" onClick={() => exportOrders(orders)}>
            Export CSV
          </button>
        )}
      </div>
      {newAlert && (
        <div className="hint row" role="status">
          <span>{newAlert}</span>
          <button className="link" type="button" onClick={() => setNewAlert("")}>
            Dismiss
          </button>
        </div>
      )}
      {!modal && <Notice error={error} />}
      {!orders.length && (
        <div className="panel empty">
          <h3>
            {kitchen
              ? "No orders in the kitchen"
              : offline && !walkIns.length
                ? "No counter orders yet"
                : "No matching orders"}
          </h3>
          <p>
            {offline
              ? "Only orders placed by staff appear here."
              : "New orders appear here automatically."}
          </p>
        </div>
      )}
      <div className="order-grid">
        {orders.map((o) => (
          <article key={o.id} className="panel stack">
            <div className="row">
              <h3>{receiptNumber(o)}</h3>
              <span className="status">{o.stage}</span>
            </div>
            <p>
              {kitchen ? (
                Math.max(0, Math.floor((now - o.created) / 60000)) +
                " min elapsed"
              ) : (
                <>
                  {when(o.created)}
                  {o.name && (
                    <>
                      {" · "}
                      <strong>{o.name}</strong>
                    </>
                  )}
                  {o.mobile && (
                    <>
                      {" · "}
                      <strong>{o.mobile}</strong>
                    </>
                  )}
                  {o.walkIn && o.name !== "Walk-in" && " · Walk-in"}
                </>
              )}
            </p>
            <b>Pickup · {o.pickup || "As soon as ready"}</b>
            <div>
              {o.lines.map((l) => (
                <p key={l.id} className="order-line">
                  {l.qty} × {l.name}
                </p>
              ))}
            </div>
            {o.instructions && <p className="hint">{o.instructions}</p>}
            {!kitchen && (
              <>
                <div className="row">
                  <b>
                    {money(o.total)} · {methods[o.method]}
                  </b>
                  <strong>
                    {o.payment === "Paid" && o.paidAt
                      ? `Paid · ${when(o.paidAt)} IST`
                      : o.payment}
                  </strong>
                </div>
                {o.reference && (
                  <p>
                    <strong>Ref. {o.reference}</strong>
                  </p>
                )}
                <div className="flex items-center gap-4">
                  {o.proof && (
                    <button
                      className="link"
                      onClick={() =>
                        void run(async () => {
                          show(
                            (
                              await api<{ image: string }>("proof", {
                                id: o.id,
                              })
                            ).image,
                          );
                          open("proof");
                        })
                      }
                    >
                      View screenshot
                    </button>
                  )}
                  <button
                    className="link"
                    onClick={() => {
                      pick(o.id);
                      open("receipt");
                    }}
                  >
                    <Printer size={16} />
                    Receipt
                  </button>
                </div>
              </>
            )}
            <fieldset disabled={busy}>{controls(o)}</fieldset>
          </article>
        ))}
      </div>
      {modal === "proof" && (
        <Modal title="Payment screenshot" close={close}>
          <p className="warning">
            Check your merchant statement before approving.
          </p>
          <img className="w-full" alt="UPI proof" src={proof} />
        </Modal>
      )}
      {modal === "receipt" && selectedOrder && (
        <Modal title="Order receipt" close={close}>
          {selectedOrder.stage === "Pending payment" &&
            selectedOrder.walkIn && (
              <fieldset disabled={busy} className="no-print mb-4">
                {controls(selectedOrder)}
              </fieldset>
            )}
          <Notice error={error} />
          <Receipt order={selectedOrder} config={data.config} />
        </Modal>
      )}
      {modal === "new" && (
        <Modal title="Walk-in order" close={close}>
          <div className="stack">
            {data.items
              .filter((i) => !i.addon && i.enabled && i.stock)
              .map((i) => (
                <div className="row" key={i.id}>
                  {itemLabel(i)} · {money(unit(i))}
                  <Qty
                    name={itemLabel(i)}
                    max={i.stock}
                    count={cart[i.id] || 0}
                    change={(n) => count({ ...cart, [i.id]: n })}
                  />
                </div>
              ))}
            <button
              disabled={!Object.values(cart).some(Boolean)}
              className="primary"
              onClick={() => open("cart")}
            >
              Review cart
            </button>
          </div>
        </Modal>
      )}
      {modal === "cart" && (
        <Cart
          walkIn
          data={counterData}
          refresh={refresh}
          cart={cart}
          change={changeQty}
          close={() => open(offline ? "" : "new")}
          complete={(r) => {
            count({});
            pick(r.id);
            open("receipt");
          }}
        />
      )}
    </div>
  );
}
