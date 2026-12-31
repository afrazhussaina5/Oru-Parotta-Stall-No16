import { useState, useEffect, useRef, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowRight,
  ShoppingBag,
  Printer,
  Clock,
  Copy,
  Check,
} from "lucide-react";
import {
  availableMethods,
  methods,
  receiptNumber,
  foodSubtotal,
  itemLabel,
  money,
  stages,
  unit,
  when,
  type Basket,
  type Catalog,
  type Config,
  type Hold,
  type Line,
  type Method,
  type Order,
} from "./model";
import { Field, Modal, Notice, Qty, Upload, Brand, StallName } from "./ui";
import { api, pad, useLive, useTask } from "./client";
export type Recent = {
  id: string;
  key: string;
  orderId?: string;
  method?: "online" | "razorpay";
  autoPay?: boolean;
  autoVerify?: boolean;
  payStatus?: string;
};
type CartProps = {
  data: Catalog;
  refresh: () => Promise<void>;
  cart: Basket;
  change: (id: string, n: number) => void;
  close: () => void;
  complete: (recent: Recent) => void;
  walkIn?: boolean;
};
function useTime() {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
function Lines({ lines, total }: { lines: Line[]; total: number }) {
  return (
    <div className="lines">
      {lines.map((l) => (
        <p className="row" key={l.id}>
          <span>
            {l.qty} × {l.name}
          </span>
          <b>{money(l.qty * l.price)}</b>
        </p>
      ))}
      <strong className="row">
        <span>Total</span>
        {money(total)}
      </strong>
    </div>
  );
}

export function Cart({
  cart,
  data,
  refresh,
  close,
  change,
  complete,
  walkIn = false,
}: CartProps) {
  const { config: s } = data;
  const [hold, setHold] = useState<Hold>();
  const key = useRef(crypto.randomUUID());
  const { error, busy, run } = useTask();
  const items = data.items.filter((i) => i.enabled && cart[i.id] > 0);
  const total = foodSubtotal(items, cart);
  const addonsOnly = items.length > 0 && items.every((i) => i.addon);
  const channelOpen = walkIn ? s.offlineOpen : s.open;
  const available = availableMethods(s, walkIn);
  const canCheckout =
    channelOpen && available.length > 0 && !busy && !addonsOnly;
  const count = items.reduce((a, i) => a + cart[i.id], 0);
  function back() {
    if (busy) return;
    if (hold) {
      setHold(undefined);
      key.current = crypto.randomUUID();
      void run(async () => {
        await api("release", { key: hold.id });
        await refresh();
      });
    } else close();
  }
  function checkout() {
    if (!canCheckout) return;
    void run(async () => {
      const result = await api<Hold>(walkIn ? "counterReserve" : "reserve", {
        key: key.current,
        items: items.map((i) => ({ id: i.id, qty: cart[i.id] })),
        total,
      });
      setHold(result);
    });
  }
  if (hold)
    return (
      <Checkout
        hold={hold}
        data={data}
        walkIn={walkIn}
        complete={(row) => {
          void refresh();
          complete(row);
        }}
        back={back}
      />
    );
  return (
    <Modal title={walkIn ? "Walk-in order" : "Your cart"} close={back}>
      <fieldset className="stack min-w-0" disabled={busy}>
        {!items.length && (
          <div className="empty">
            <ShoppingBag />
            <h3>Your cart is empty</h3>
            <button className="primary" onClick={close}>
              Browse menu
            </button>
          </div>
        )}
        {items.map((i) => (
          <div className="row" key={i.id}>
            <img className="thumb" src={i.image || "/mark.svg"} alt="" />
            <div className="grow">
              <b>{itemLabel(i)}</b>
              <p>{money(unit(i) * cart[i.id])}</p>
              {i.stock < cart[i.id] && (
                <small className="low">
                  {i.stock ? "Reduce the quantity to continue." : "Sold out"}
                </small>
              )}
            </div>
            <Qty
              name={itemLabel(i)}
              count={cart[i.id]}
              max={Math.min(i.stock, s.maxQty - count + cart[i.id])}
              change={(n) => change(i.id, n)}
            />
          </div>
        ))}
        {!!items.length && (
          <>
            <strong className="row text-xl" aria-live="polite">
              Total <span>{money(total)}</span>
            </strong>
            <Notice error={error} />
            {addonsOnly && <small>Add a menu item to check out.</small>}
            {channelOpen && !available.length && (
              <small>
                {walkIn
                  ? "Enable Cash at stall or UPI QR in Website settings."
                  : "Enable PayU, Razorpay or Cash at stall in Website settings."}
              </small>
            )}
            <button
              className="primary"
              disabled={!canCheckout}
              onClick={checkout}
            >
              {!channelOpen
                ? walkIn
                  ? "Offline orders paused"
                  : "Ordering paused"
                : !available.length
                  ? "Payment unavailable"
                  : "Checkout"}{" "}
              <ArrowRight size={18} />
            </button>
            <button className="link" onClick={close}>
              Continue shopping
            </button>
          </>
        )}
      </fieldset>
    </Modal>
  );
}
export function Checkout({
  hold,
  data,
  walkIn = false,
  complete,
  back,
}: Pick<CartProps, "data" | "walkIn" | "complete"> & {
  hold: Hold;
  back: () => void;
}) {
  const s = data.config;
  const now = useTime();
  const { error, busy, run } = useTask();
  const channelOpen = walkIn ? s.offlineOpen : s.open;
  const available = availableMethods(s, walkIn);
  const [selectedMethod, setMethod] = useState<Method>(
    () => available[0] ?? (walkIn ? "cash" : "online"),
  );
  const method = available.includes(selectedMethod)
    ? selectedMethod
    : (available[0] ?? selectedMethod);
  const [proof, upload] = useState("");
  const [festDate, setFestDate] = useState("7 Jan");
  const [pickupTime, setPickupTime] = useState("");
  const [showOptional, setShowOptional] = useState(s.pickupRequired);
  const hasRazorpay = available.includes("razorpay");
  useEffect(() => {
    if (hasRazorpay) void loadRazorpay().catch(() => {});
  }, [hasRazorpay]);
  function place(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    const pickup = walkIn
      ? pickupTime
      : pickupTime
        ? `${festDate} · ${pickupTime}`
        : festDate;
    void run(async () => {
      const order = await api<Order>("place", {
        name: "",
        mobile: "",
        instructions: "",
        reference: "",
        ...fields,
        pickup,
        method,
        walkIn,
        key: hold.id,
        proof: method === "upi" ? proof : "",
      });
      complete({
        id: order.id,
        key: hold.id,
        orderId: order.orderId,
        method:
          method === "razorpay"
            ? "razorpay"
            : method === "online"
              ? "online"
              : undefined,
        autoPay: method === "online" || method === "razorpay",
      });
    });
  }
  const time = Math.min(
    600,
    Math.max(0, Math.ceil((hold.expires - now) / 1000)),
  );
  const uri =
    "upi://pay?" +
    new URLSearchParams({
      pa: s.upiId,
      pn: "LIVE PAROTTA",
      am: (hold.total / 100).toFixed(2),
      cu: "INR",
    }).toString();
  return (
    <Modal
      title="Checkout"
      close={() => {
        if (!busy) back();
      }}
    >
      <form className="stack" onSubmit={place}>
        <div className="hint">
          <Clock size={17} />
          {time
            ? "Reserved for " +
              pad(Math.floor(time / 60)) +
              ":" +
              pad(time % 60)
            : "Hold expired. Go back to start again."}
        </div>
        <Lines lines={hold.lines} total={hold.total} />
        <div className="pair">
          <Field label={walkIn ? "Customer name (optional)" : "Your name"}>
            <input
              name="name"
              required={!walkIn}
              placeholder={walkIn ? "Walk-in" : undefined}
              autoComplete={walkIn ? "off" : "given-name"}
              maxLength={70}
            />
          </Field>
          <Field label={walkIn ? "Mobile number (optional)" : "Mobile number"}>
            <input
              name="mobile"
              required={!walkIn}
              autoComplete={walkIn ? "off" : "tel-national"}
              inputMode="tel"
              pattern="[6-9][0-9]{9}"
              placeholder="10 digits"
            />
          </Field>
        </div>
        {!walkIn && (
          <fieldset>
            <legend>Fest pickup date</legend>
            <div className="choices">
              {["7 Jan", "8 Jan", "9 Jan"].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={festDate === d}
                  onClick={() => setFestDate(d)}
                >
                  {d}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {showOptional ? (
          <div className="pair">
            <Field
              label={
                s.pickupRequired ? "Pickup time" : "Pickup time (optional)"
              }
            >
              <input
                type="time"
                value={pickupTime}
                onChange={(e) => setPickupTime(e.target.value)}
                required={s.pickupRequired}
              />
            </Field>
            <Field label="Kitchen note (optional)">
              <input
                name="instructions"
                maxLength={140}
                placeholder="Less spicy, for example"
              />
            </Field>
          </div>
        ) : (
          <button
            type="button"
            className="link self-start"
            onClick={() => setShowOptional(true)}
          >
            + Add pickup time or kitchen note (optional)
          </button>
        )}
        <fieldset>
          <legend>Payment method</legend>
          <div className="choices">
            {available.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
              >
                {methods[m]}
              </button>
            ))}
          </div>
          {!available.length && (
            <small className="low">
              {walkIn
                ? "Enable Cash at stall or UPI QR in Website settings."
                : "PayU, Razorpay and Cash at stall are unavailable for online orders right now."}
            </small>
          )}
        </fieldset>
        {method === "upi" && s.upi && (
          <div className="stack soft">
            <div className="qr">
              {data.demo ? (
                <>
                  <QRCodeSVG value="LIVE PAROTTA DEMO - DO NOT PAY" />
                  <strong>Demo only · Do not send money</strong>
                </>
              ) : s.qr ? (
                <img width={188} src={s.qr} alt="Merchant UPI QR" />
              ) : (
                <QRCodeSVG size={170} value={uri} />
              )}
              <b>
                {money(hold.total)} · {s.upiId}
              </b>
              {!data.demo && (
                <a className="link" href={uri}>
                  Open UPI app
                </a>
              )}
            </div>
            <Field label="UPI transaction reference">
              <input
                required
                name="reference"
                pattern="[a-zA-Z0-9]{6,35}"
                placeholder="Enter the UTR from your payment app"
              />
            </Field>
            <Upload
              value={proof}
              set={upload}
              label="Payment screenshot (optional)"
            />
            <small>
              Staff will verify the transfer before confirming your order.
            </small>
          </div>
        )}
        {method === "cash" && (
          <p className="muted">
            Pay at the counter within 30 minutes. Your order ID will appear here
            once the cashier confirms payment.
          </p>
        )}
        {(method === "online" || method === "razorpay") && (
          <p>
            {method === "razorpay"
              ? "Razorpay Checkout will open immediately after placing your order."
              : "PayU payment page will open immediately after placing your order."}
          </p>
        )}
        <Notice error={error} />
        <button
          disabled={
            busy || !time || !channelOpen || !available.includes(method)
          }
          className="primary"
        >
          {busy
            ? "Placing order…"
            : method === "online" || method === "razorpay"
              ? `Pay with ${methods[method]} · ` + money(hold.total)
              : "Place order · " + money(hold.total)}
        </button>
        <button type="button" disabled={busy} className="link" onClick={back}>
          Back to cart
        </button>
      </form>
    </Modal>
  );
}
export function Receipt({
  order: o,
  config,
}: {
  order: Order;
  config: Config;
}) {
  const paid = o.payment === "Paid";
  const issued = paid || o.payment === "Refunded";
  const number = receiptNumber(o);
  const [copyMessage, setCopyMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(number);
      setCopyMessage("Copied");
    } catch {
      setCopyMessage("Select and copy the number above.");
    }
  }
  const collect = o.stage !== "Completed" && o.stage !== "Cancelled";
  const counterConfirmed =
    o.walkIn &&
    o.payment === "Paid" &&
    (o.stage === "Confirmed" || o.stage === "Completed");
  return (
    <div className="receipt stack">
      <Brand logo={config.logo} />
      <StallName />
      {issued ? (
        <div className="receipt-number" aria-live="polite" aria-atomic="true">
          <small>
            <strong>Order ID</strong>
          </small>
          <div className="row">
            <h3>{number}</h3>
            <button className="link no-print" onClick={copy} type="button">
              <Copy size={16} /> Copy
            </button>
          </div>
          {copyMessage && <small className="no-print">{copyMessage}</small>}
          {paid && (
            <small>
              <strong>
                {o.walkIn && o.method === "cash"
                  ? "Cash Paid – Order Confirmed"
                  : o.walkIn && o.method === "upi"
                    ? "UPI Payment – Order Confirmed"
                    : "Payment confirmed"}{" "}
                · Ordered {when(o.created)} IST
              </strong>
            </small>
          )}
          {!paid && (
            <small>
              <strong>Ordered {when(o.created)} IST</strong>
            </small>
          )}
        </div>
      ) : (
        <small>
          <strong>Ordered {when(o.created)} IST</strong>
        </small>
      )}
      {paid && o.stage !== "Ready for pickup" && o.stage !== "Completed" && (
        <div className="soft counter-confirmed">
          <b>
            Payment confirmed! Order {number} is being prepared at{" "}
            {config.location || "Stall No. 16"}.
          </b>
        </div>
      )}
      {o.stage === "Ready for pickup" && (
        <div className="soft counter-confirmed">
          <b>
            Ready! Please collect your order at{" "}
            {config.location || "Stall No. 16"}.
          </b>
        </div>
      )}
      {o.stage === "Pending payment" &&
        (o.method === "online" || o.method === "razorpay") && (
          <div className="hint">
            <b>
              Payment pending — complete payment below to confirm your order.
            </b>
          </div>
        )}
      {o.stage === "Pending payment" && o.method === "cash" && (
        <div className="hint stack">
          <b>Ref: {o.id}</b>
          <div className="steps" aria-label="Order progress">
            {stages.slice(0, 5).map((stage, i) => (
              <span key={stage} className={i === 0 ? "done" : ""} />
            ))}
          </div>
          <span>
            Show this reference &amp; pay at {config.location || "Stall No. 16"}{" "}
            counter to confirm &amp; collect your order.
          </span>
        </div>
      )}
      {!(o.stage === "Pending payment" && o.payment === "Pending") && (
        <div className={"soft stack" + (counterConfirmed ? " counter-confirmed" : "")}>
          <b>
            {counterConfirmed
              ? o.method === "cash"
                ? "Cash Paid – Order Confirmed"
                : "UPI Payment – Order Confirmed"
              : o.stage}
          </b>
          {!counterConfirmed && o.stage !== "Cancelled" && (
            <div className="steps">
              {stages.slice(0, 5).map((stage, i) => (
                <span
                  key={stage}
                  className={i <= stages.indexOf(o.stage) ? "done" : ""}
                />
              ))}
            </div>
          )}
          {!counterConfirmed && (
            <div className="row">
              <b>{methods[o.method]}</b>
              <b>
                {o.walkIn && o.payment === "Paid"
                  ? o.method === "cash"
                    ? "Cash paid"
                    : o.method === "upi"
                      ? "UPI paid"
                      : o.payment
                  : o.payment}
              </b>
            </div>
          )}
          {collect && !paid && (
            <small>
              <strong>
                {o.method === "cash"
                  ? "Pay at the counter by " + when(o.expiresAt) + " IST."
                  : o.method === "upi"
                    ? "We’ll confirm your order once staff verify your transfer."
                    : "Payment is pending."}
              </strong>
            </small>
          )}
        </div>
      )}
      <Lines lines={o.lines} total={o.total} />
      <div>
        <strong>{o.name}</strong>
        {o.mobile && <strong> · {o.mobile}</strong>}
        <p>
          <strong>
            Kerala Specials · {config.location || "Stall No. 16"}
          </strong>
        </p>
        {o.pickup && (
          <p>
            <strong>
              Pickup: {o.pickup}
              {/\d:\d/.test(o.pickup) ? " IST" : ""}
            </strong>
          </p>
        )}
        <small className="block">
          <strong>
            Contact: {config.contact || "8500282097, 6300192136, 9515319643"}
          </strong>
        </small>
        {o.instructions && <p>{o.instructions}</p>}
      </div>
      {issued && (
        <button onClick={() => window.print()} className="secondary no-print">
          <Printer size={17} />
          Print receipt
        </button>
      )}
    </div>
  );
}
async function postJson<T = unknown>(url: string, body: object): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const unavailable =
    "The stall service is temporarily unavailable. Please try again.";
  const result = await response.json().catch(() => {
    throw Error(unavailable);
  });
  if (!response.ok)
    throw Error(typeof result?.error === "string" ? result.error : unavailable);
  return result;
}
type RazorpayCheckoutData = {
  key_id: string;
  order_id: string;
  amount: number;
  currency: string;
};
type RazorpayPaymentResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
type RazorpayModal = {
  open: () => void;
  on?: (
    event: string,
    cb: (res: { error?: { description?: string } }) => void,
  ) => void;
};
type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: (response: RazorpayPaymentResponse) => void;
  modal: { ondismiss: () => void };
};
declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayModal;
  }
}
let razorpayScript: Promise<void> | undefined;
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  if (!razorpayScript) {
    razorpayScript = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () =>
        window.Razorpay
          ? resolve()
          : reject(Error("Razorpay Checkout did not load."));
      script.onerror = () =>
        reject(
          Error(
            "Razorpay Checkout could not load. Check your connection and retry.",
          ),
        );
      document.head.appendChild(script);
    }).catch((error) => {
      razorpayScript = undefined;
      throw error;
    });
  }
  return razorpayScript;
}
async function payRazorpay(
  current: Recent | { id: string; method?: "online" | "razorpay" },
  onOpen?: () => void,
  onClose?: () => void,
) {
  const counter = !("key" in current);
  const [started] = await Promise.all([
    counter
      ? api<RazorpayCheckoutData & { confirmed?: boolean }>(
          "razorpayGateway",
          current,
        )
      : postJson<RazorpayCheckoutData & { confirmed?: boolean }>(
          "/api/razorpay-create-order",
          current,
        ),
    loadRazorpay(),
  ]);
  if (started.confirmed) return;
  if (!window.Razorpay) throw Error("Razorpay Checkout is unavailable.");
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let failureReason = "";
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      onClose?.();
      if (err) reject(err);
      else resolve();
    };
    const checkout = new window.Razorpay!({
      key: started.key_id,
      order_id: started.order_id,
      amount: started.amount,
      currency: started.currency,
      name: "Oru Parotta · Stall 16",
      description: "Parotta order",
      handler: (payment) => {
        onClose?.();
        void (async () => {
          try {
            const body = { id: current.id, ...payment };
            const result = counter
              ? await api<{ confirmed: boolean }>("razorpayVerify", body)
              : await postJson<{ confirmed: boolean }>(
                  "/api/razorpay-verify-payment",
                  { ...body, key: current.key },
                );
            if (!result.confirmed)
              throw Error(
                "Payment is still processing. Tap Check payment status in a moment.",
              );
            finish();
          } catch (error) {
            finish(error);
          }
        })();
      },
      modal: {
        ondismiss: () =>
          finish(
            Error(
              failureReason ||
                "Payment was not completed. Tap Pay with Razorpay to try again.",
            ),
          ),
      },
    });
    checkout.on?.("payment.failed", (res) => {
      failureReason =
        res.error?.description ||
        "Payment failed on Razorpay. Please try again.";
    });
    onOpen?.();
    checkout.open();
  });
}

export async function payOnline(
  current: Recent | { id: string; method?: "online" | "razorpay" },
  onOpen?: () => void,
  onClose?: () => void,
) {
  if (current.method === "razorpay") return payRazorpay(current, onOpen, onClose);
  const counter = !("key" in current);
  const result = counter
    ? await api<{
        payment_url?: string;
        invoice_number?: string;
        confirmed?: boolean;
      }>("counterGateway", current)
    : await postJson<{
        payment_url?: string;
        invoice_number?: string;
        confirmed?: boolean;
      }>("/api/create-order", current);
  if (result.confirmed) return;
  if (!result.payment_url) throw Error("PayU payment link is unavailable.");
  if (counter) {
    const tab = window.open(
      result.payment_url,
      "_blank",
      "noopener,noreferrer",
    );
    if (!tab) window.location.assign(result.payment_url);
    return;
  }
  window.location.assign(result.payment_url);
}
export function Track({
  history,
  current,
  select,
  close,
  config,
}: {
  history: Recent[];
  current?: Recent;
  select: (r?: Recent) => void;
  close: () => void;
  config: Config;
}) {
  const { error, busy, run } = useTask();
  const [paying, setPaying] = useState(false);
  const autoPaid = useRef("");
  const autoVerified = useRef("");
  const {
    data,
    refresh,
    error: loadError,
  } = useLive<Order>(current ? "receipt_" + current.id : "", () =>
    api("track", current),
  );
  useEffect(() => {
    if (
      current &&
      data?.id === current.id &&
      data.orderId &&
      current.orderId !== data.orderId
    )
      select({ ...current, orderId: data.orderId });
  }, [current, data, select]);
  useEffect(() => {
    if (paying && data && data.id === current?.id && data.payment === "Paid") {
      setPaying(false);
    }
  }, [paying, data, current]);
  useEffect(() => {
    if (
      !current?.autoPay ||
      autoPaid.current === current.id ||
      data?.id !== current.id ||
      (data.method !== "online" && data.method !== "razorpay") ||
      data.stage !== "Pending payment"
    )
      return;
    autoPaid.current = current.id;
    void run(async () => {
      try {
        await payOnline(
          {
            ...current,
            method: data.method === "razorpay" ? "razorpay" : "online",
          },
          () => setPaying(true),
          () => setPaying(false),
        );
      } finally {
        setPaying(false);
        await refresh();
      }
    });
  }, [current, data, refresh]);
  useEffect(() => {
    if (
      !current?.autoVerify ||
      autoVerified.current === current.id ||
      data?.id !== current.id ||
      data.method !== "online" ||
      data.stage !== "Pending payment"
    )
      return;
    autoVerified.current = current.id;
    void run(async () => {
      await postJson("/api/verify-payment", {
        id: current.id,
        key: current.key,
      });
      await refresh();
    });
  }, [current, data, refresh]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      const r = await api<Recent>("track", {
        id: form.get("id"),
        mobile: form.get("mobile"),
      });
      select({ id: r.id, key: r.key, orderId: r.orderId });
    });
  }
  return (
    <Modal
      title={current ? "Order receipt" : "Track Order"}
      close={close}
      hidden={paying}
    >
      {current ? (
        <div className="stack">
          <Notice
            error={
              loadError || (data?.stage === "Pending payment" ? error : "")
            }
          />
          {data?.id === current.id ? (
            <>
              <Receipt key={receiptNumber(data)} order={data} config={config} />
              {(data.method === "online" || data.method === "razorpay") &&
                data.stage === "Pending payment" && (
                  <>
                    {current.payStatus === "failure" && !error && (
                      <Notice
                        error={`Payment was not completed on ${data.method === "razorpay" ? "Razorpay" : "PayU"}. Retry payment below.`}
                      />
                    )}
                    <button
                      className="primary"
                      disabled={busy || paying}
                      onClick={() =>
                        void run(async () => {
                          try {
                            await payOnline(
                              {
                                ...current,
                                method:
                                  data.method === "razorpay"
                                    ? "razorpay"
                                    : "online",
                              },
                              () => setPaying(true),
                              () => setPaying(false),
                            );
                          } finally {
                            setPaying(false);
                            await refresh();
                          }
                        })
                      }
                    >
                      {paying
                        ? `Opening ${data.method === "razorpay" ? "Razorpay" : "PayU"}…`
                        : `Pay ${money(data.total)} with ${data.method === "razorpay" ? "Razorpay" : "PayU"}`}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || paying}
                      onClick={() =>
                        void run(async () => {
                          const res =
                            data.method === "razorpay"
                              ? await postJson<{
                                  confirmed?: boolean;
                                  status?: string;
                                }>("/api/razorpay-verify-payment", {
                                  id: current.id,
                                  key: current.key,
                                })
                              : await postJson<{
                                  confirmed?: boolean;
                                  status?: string;
                                }>("/api/verify-payment", {
                                  id: current.id,
                                  key: current.key,
                                });
                          await refresh();
                          if (!res?.confirmed) {
                            throw Error(
                              `Payment not completed yet (status: ${res?.status || "pending"}). Tap Pay with ${data.method === "razorpay" ? "Razorpay" : "PayU"} to pay.`,
                            );
                          }
                        })
                      }
                    >
                      Check payment status
                    </button>
                  </>
                )}
            </>
          ) : loadError ? (
            <div className="stack">
              <b>
                {current.orderId
                  ? "Track with " + current.orderId
                  : "Receipt unavailable"}
              </b>
              <button className="secondary" onClick={refresh}>
                Retry receipt
              </button>
            </div>
          ) : (
            <p>Loading receipt…</p>
          )}
          <button className="link" onClick={() => select()}>
            Track another order
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit}>
          <Field label="Order ID">
            <input required name="id" maxLength={64} placeholder="LP0001" />
          </Field>
          <Field label="Mobile number">
            <input
              required
              name="mobile"
              placeholder="10 digits"
              inputMode="tel"
              pattern="[6-9][0-9]{9}"
            />
          </Field>
          <Notice error={error} />
          <button disabled={busy} className="primary">
            Track order
          </button>
          {history.length > 0 && <b>Recent orders on this device</b>}
          {history.map((r) => (
            <button
              key={r.id}
              type="button"
              className="secondary"
              onClick={() => select(r)}
            >
              <Check size={17} />
              {r.orderId || "Pending order"}
            </button>
          ))}
        </form>
      )}
    </Modal>
  );
}
