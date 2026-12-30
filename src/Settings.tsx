import { useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  categories,
  expenseTypes,
  itemLabel,
  money,
  unit,
  when,
  type Config,
  type Item,
  type Staff,
} from "./model";
import { api, csv, useTask } from "./client";
import { Field, Modal, Notice, StallName, Switch, Upload } from "./ui";
import type { PanelProps } from "./Staff";
const blank: Item = {
  id: "",
  name: "",
  description: "",
  stock: 0,
  price: 0,
  category: "Parottas",
  addon: false,
  discount: 0,
  badge: "",
  position: 0,
  image: "",
  veg: true,
  egg: false,
  enabled: true,
};
function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
function rupees(v: string) {
  return Math.round(Number(v) * 100);
}
function NumberInput({
  label,
  name,
  amount,
  min = 0,
  max = 100000,
  decimal = false,
}: {
  label: string;
  name: string;
  amount?: number;
  min?: number;
  max?: number;
  decimal?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        step={decimal ? ".01" : "1"}
        required
        defaultValue={amount}
      />
    </Field>
  );
}
type Save = (action: string, data: object) => void;
function ItemForm({
  item,
  save,
  busy,
}: {
  item: Item;
  save: Save;
  busy: boolean;
}) {
  const [image, set] = useState(item.image);
  const [vegetarian, setVegetarian] = useState(item.veg);
  function submit(e: FormEvent<HTMLFormElement>) {
    const f = values(e);
    save("saveItem", {
      ...f,
      id: item.id || undefined,
      addon: item.addon,
      image,
      stock: +f.stock,
      previousStock: item.stock,
      enabled: item.enabled,
      veg: !!f.veg,
      egg: !!f.egg,
      variant: item.variant,
      curry: !item.addon && !!f.curry,
      position: +f.position,
      price: rupees(f.price),
      discount: +f.discount,
    });
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Field label="Name">
        <input name="name" defaultValue={item.name} required maxLength={60} />
      </Field>
      <Field label="Description">
        <textarea
          name="description"
          defaultValue={item.description}
          maxLength={140}
        />
      </Field>
      <div className="pair">
        <Field label="Category">
          <select name="category" defaultValue={item.category}>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Badge">
          <input
            name="badge"
            maxLength={24}
            defaultValue={item.badge}
            placeholder="Bestseller"
          />
        </Field>
        <NumberInput
          label="Price (₹)"
          name="price"
          amount={item.price / 100}
          decimal
          min={1}
        />
        <NumberInput
          label="Discount (%)"
          name="discount"
          amount={item.discount}
          max={90}
        />
        <NumberInput label="Available stock" name="stock" amount={item.stock} />
        <NumberInput
          label="Menu position"
          name="position"
          amount={item.position}
        />
        <label>
          <input
            name="veg"
            type="checkbox"
            checked={vegetarian}
            onChange={(e) => setVegetarian(e.target.checked)}
          />{" "}
          Vegetarian
        </label>
        <label>
          <input name="egg" type="checkbox" defaultChecked={item.egg ?? false} />{" "}
          Egg
        </label>
        {!item.addon && (
          <label>
            <input name="curry" type="checkbox" defaultChecked={item.curry} />{" "}
            Serve with {vegetarian ? "Veg" : "Non-Veg"} Curry
          </label>
        )}
      </div>
      <Upload value={image} set={set} label="Item photo" />
      <button className="primary" disabled={busy}>
        Save item
      </button>
    </form>
  );
}
function Website({
  config,
  payuConfigured,
  razorpayConfigured,
  save,
  busy,
}: {
  config: Config;
  payuConfigured: boolean;
  razorpayConfigured: boolean;
  save: Save;
  busy: boolean;
}) {
  const [s, set] = useState(config);
  const fields = {
    location: "Stall location",
    hours: "Opening hours",
    contact: "Contact details",
    announcement: "Announcement",
    upiId: "Merchant UPI ID",
  };
  const switches = {
    open: "Online orders",
    offlineOpen: "Offline orders",
    pickupRequired: "Require pickup time",
    online: "PayU (Online orders)",
    razorpay: "Razorpay (Online orders)",
    cash: "Cash at stall",
    upi: "UPI QR",
  };
  return (
    <form
      className="panel stack"
      onSubmit={(e) => {
        e.preventDefault();
        save("settings", s);
      }}
    >
      <div className="toolbar">
        {(Object.keys(switches) as (keyof typeof switches)[]).map((k) => (
          <Switch
            key={k}
            value={s[k]}
            label={switches[k]}
            onChange={(value) => set({ ...s, [k]: value })}
          />
        ))}
      </div>
      <small>
        Online orders accept PayU, Razorpay and Cash at stall. Offline (counter)
        orders accept Cash at stall and UPI QR.
        {!payuConfigured &&
          " Set PAYU_CLIENT_ID, PAYU_CLIENT_SECRET, and PAYU_MERCHANT_ID on the server to enable PayU."}
        {!razorpayConfigured &&
          " Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server to enable Razorpay."}
      </small>
      <div className="pair">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
          <Field label={fields[k]} key={k}>
            <input
              value={s[k]}
              maxLength={140}
              onChange={(e) => set({ ...s, [k]: e.target.value })}
            />
          </Field>
        ))}
        <Field label="Maximum items per order">
          <input
            type="number"
            value={s.maxQty}
            required
            min={1}
            max={100}
            onChange={(e) => set({ ...s, maxQty: Number(e.target.value) })}
          />
        </Field>
      </div>
      <Upload
        value={s.logo}
        set={(logo) => set({ ...s, logo })}
        label="Stall logo"
      />
      <Upload
        value={s.qr}
        set={(qr) => set({ ...s, qr })}
        label="Merchant QR (optional)"
      />
      <small>
        Leave the QR blank to generate an amount-specific code from the UPI ID.
        Check the merchant and amount before opening orders.
      </small>
      <button className="primary self-start" disabled={busy}>
        Save settings
      </button>
      <div className="qr">
        <h3>LIVE PAROTTA</h3>
        <StallName />
        <QRCodeSVG value={location.origin} size={222} level="M" />
        <p>{location.origin}</p>
        <button
          type="button"
          className="secondary"
          onClick={() => window.print()}
        >
          Print menu QR
        </button>
      </div>
    </form>
  );
}
export default function Settings({ page, data, refresh }: PanelProps) {
  const { busy, run, fail, error } = useTask();
  const [edit, setEdit] = useState<Item>();
  const [staff, assign] = useState<Partial<Staff>>();
  const [q, search] = useState("");
  const [success, notice] = useState("");
  const [revision, reset] = useState(0);
  const [menuTab, setMenuTab] = useState<"food" | "combo" | "addon" | "all">(
    "food",
  );
  const [announcement, setAnnouncement] = useState(data.config.announcement);
  const [expenseCategory, setExpenseCategory] = useState("");
  const [expenseKey, setExpenseKey] = useState(() => crypto.randomUUID());
  const close = () => {
    setEdit(undefined);
    assign(undefined);
    fail("");
  };
  function save(action: string, body: object) {
    notice("");
    void run(async () => {
      await api(action, body);
      if (action === "expense") setExpenseKey(crypto.randomUUID());
      close();
      await refresh();
      reset((r) => r + 1);
      notice("Saved");
    });
  }
  const menuPage = page === "Menu & Stock";
  const offersPage = page === "Offers & Combos";
  const addon = page === "Add-ons" || (menuPage && menuTab === "addon");
  const comboOnly = menuPage && menuTab === "combo";
  const inventory = page === "Inventory" || (menuPage && menuTab === "all");
  async function restockFest() {
    notice("");
    await run(async () => {
      for (const item of data.items) {
        const target = item.id === "kaju" ? 100 : 1000;
        if (item.stock !== target) {
          await api("saveItem", {
            ...item,
            stock: target,
            previousStock: item.stock,
          });
        }
      }
      await refresh();
      notice("Stock updated: 1000 for dishes & extras, 100 for Kaju");
    });
  }
  const match = (value: string) =>
    value.toLowerCase().includes(q.trim().toLowerCase());
  const payer = (id?: string) =>
    data.partners.find((p) => p.id === id)?.name ?? "Stall";
  const expenses =
    page === "Expenses"
      ? data.expenses
          .filter((e) =>
            match([e.category, e.note, payer(e.partnerId)].join(" ")),
          )
          .sort((a, b) => b.created - a.created)
      : [];
  const customers = new Map<
    string,
    { name: string; count: number; paid: number }
  >();
  for (const o of data.orders) {
    if (!o.mobile) continue;
    const customer = customers.get(o.mobile) || {
      name: o.name,
      count: 0,
      paid: 0,
    };
    customer.count++;
    if (o.payment === "Paid") customer.paid += o.total;
    customers.set(o.mobile, customer);
  }
  return (
    <div className="stack">
      {!edit && !staff && <Notice error={error} />}
      {success && (
        <div role="status" className="hint">
          {success}
        </div>
      )}
      {page !== "Website settings" && (
        <div className="toolbar">
          <input
            className="control"
            type="search"
            placeholder={"Search " + page.toLowerCase()}
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {(menuPage || ["Food items"].includes(page)) && (
            <>
              <button
                className="primary"
                onClick={() =>
                  setEdit({ ...blank, addon: false, position: data.items.length })
                }
              >
                + Add item
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void restockFest()}
              >
                Set Fest Stock (1000 / Kaju 100)
              </button>
            </>
          )}
          {offersPage && (
            <button
              className="primary"
              onClick={() =>
                setEdit({
                  ...blank,
                  category: "Combos",
                  badge: "Combo Deal",
                  image: "/food/combo.webp",
                  stock: 1000,
                  addon: false,
                  position: data.items.length,
                })
              }
            >
              + Create Combo Offer
            </button>
          )}
          {page === "Staff" && (
            <button
              className="primary"
              onClick={() => assign({ active: true })}
            >
              + Add staff
            </button>
          )}
        </div>
      )}
      {menuPage && (
        <div className="categories" role="tablist" aria-label="Menu & Stock filter">
          {(
            [
              ["food", "Food items"],
              ["combo", "Combos"],
              ["all", "All Stock"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={menuTab === id}
              onClick={() => setMenuTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {(menuPage || ["Food items", "Inventory", "Add-ons"].includes(page)) && (
        <section className="panel">
          {data.items
            .filter(
              (i) =>
                !i.addon &&
                (inventory ||
                  (comboOnly
                    ? i.category === "Combos"
                    : i.addon === addon)) &&
                match(itemLabel(i) + " " + i.category),
            )
            .map((i) => (
              <div className="record" key={i.id}>
                <img className="thumb" src={i.image || "/mark.svg"} alt="" />
                <div className="grow">
                  <b>{itemLabel(i)}</b>
                  <p>
                    {money(unit(i))}
                    {i.discount > 0 && ` (${i.discount}% off)`} · {i.stock}{" "}
                    available ·{" "}
                    {i.enabled ? (i.stock ? "Active" : "Sold out") : "Hidden"}
                  </p>
                  {i.description && (
                    <small className="block muted">{i.description}</small>
                  )}
                </div>
                <button
                  disabled={busy}
                  className="secondary"
                  title="Add 10 to stock"
                  onClick={() =>
                    save("saveItem", {
                      ...i,
                      stock: i.stock + 10,
                      previousStock: i.stock,
                    })
                  }
                >
                  +10
                </button>
                <button
                  disabled={busy}
                  className="secondary"
                  title="Add 50 to stock"
                  onClick={() =>
                    save("saveItem", {
                      ...i,
                      stock: i.stock + 50,
                      previousStock: i.stock,
                    })
                  }
                >
                  +50
                </button>
                <button className="secondary" onClick={() => setEdit(i)}>
                  Edit
                </button>
                <button
                  disabled={busy}
                  className="secondary"
                  onClick={() =>
                    save("saveItem", {
                      ...i,
                      enabled: !i.enabled,
                      previousStock: i.stock,
                    })
                  }
                >
                  {i.enabled ? "Disable" : "Enable"}
                </button>
                {i.stock > 0 && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      save("saveItem", {
                        ...i,
                        stock: 0,
                        previousStock: i.stock,
                      })
                    }
                  >
                    Mark sold out
                  </button>
                )}
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("Remove " + itemLabel(i) + " from the menu?"))
                      save("deleteItem", i);
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          {!data.items.some((i) => inventory || i.addon === addon) && (
            <p>No items yet.</p>
          )}
        </section>
      )}
      {offersPage && (
        <>
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault();
              save("settings", { ...data.config, announcement });
            }}
          >
            <h3>Storefront Offer Banner</h3>
            <small>
              Shows as a highlighted banner right above the hero on the customer
              website.
            </small>
            <div className="categories">
              {[
                "🔥 Fest Special Combos Live at Stall No. 16!",
                "⚡ Pre-order online & skip the queue at Stall No. 16",
                "🎉 Flat 15% OFF on Combos today!",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAnnouncement(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="toolbar">
              <Field label="Banner message (leave empty to hide)">
                <input
                  value={announcement}
                  maxLength={140}
                  onChange={(e) => setAnnouncement(e.target.value)}
                  placeholder="Type your offer announcement..."
                />
              </Field>
              <button className="primary" disabled={busy}>
                Update banner
              </button>
            </div>
          </form>

          <section className="panel stack">
            <div className="row flex-wrap">
              <div>
                <h3>Combos &amp; Item Discounts</h3>
                <small>
                  Click a discount % to apply an instant offer on any dish or
                  combo.
                </small>
              </div>
              <span className="status">
                {data.items.filter((i) => i.discount > 0 || i.category === "Combos").length}{" "}
                active offers / combos
              </span>
            </div>
            {data.items
              .filter((i) => !i.addon && match(itemLabel(i) + " " + i.category))
              .map((i) => (
                <div className="record" key={i.id}>
                  <img className="thumb" src={i.image || "/mark.svg"} alt="" />
                  <div className="grow">
                    <b>
                      {itemLabel(i)}{" "}
                      {i.category === "Combos" && (
                        <span className="status">Combo</span>
                      )}
                    </b>
                    <p>
                      {money(unit(i))}{" "}
                      {i.discount > 0 && (
                        <>
                          <del>{money(i.price)}</del> ·{" "}
                          <b className="green">{i.discount}% OFF</b>
                        </>
                      )}{" "}
                      · {i.stock} in stock
                    </p>
                  </div>
                  <div className="choices">
                    {[0, 10, 15, 20, 25].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        disabled={busy}
                        aria-pressed={i.discount === pct}
                        onClick={() =>
                          save("saveItem", {
                            ...i,
                            discount: pct,
                            previousStock: i.stock,
                          })
                        }
                      >
                        {pct === 0 ? "No offer" : `${pct}%`}
                      </button>
                    ))}
                  </div>
                  <button className="secondary" onClick={() => setEdit(i)}>
                    Edit
                  </button>
                </div>
              ))}
          </section>
        </>
      )}
      {edit && (
        <Modal title={edit.id ? "Edit item" : "New item"} close={close}>
          <Notice error={error} />
          <ItemForm item={edit} save={save} busy={busy} />
        </Modal>
      )}
      {page === "Website settings" && (
        <>
          <Website
            key={revision}
            config={data.config}
            payuConfigured={data.payuConfigured}
            razorpayConfigured={data.razorpayConfigured}
            save={save}
            busy={busy}
          />
          <div className="panel row flex-wrap">
            <div>
              <h3>Fresh Launch Reset</h3>
              <small className="muted">
                Clear all test orders, test payments, and trial items, and reset
                order numbers to LP0001.
              </small>
            </div>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => {
                if (
                  prompt(
                    "Type RESET to clear all test orders, payments, and trial items and restart from LP0001:",
                  ) !== "RESET"
                )
                  return;
                try {
                  localStorage.removeItem("lp.offline.queue");
                  localStorage.removeItem("lp.offline.seq");
                  localStorage.removeItem("lp.offline.board");
                } catch {}
                void save("resetTestOrders", {});
              }}
            >
              Reset test data to zero
            </button>
          </div>
        </>
      )}
      {page === "Expenses" && (
        <>
          <div className="panel row flex-wrap">
            <div>
              <small>
                {q ? "Matching expenses" : "Total expenditure"} ·{" "}
                {expenses.length} entries
              </small>
              <h3>{money(expenses.reduce((n, e) => n + e.amount, 0))}</h3>
            </div>
            <button
              className="secondary"
              disabled={!expenses.length}
              onClick={() =>
                csv("expenses", [
                  [
                    "Date (IST)",
                    "Category",
                    "Paid by",
                    "Amount INR",
                    "Details",
                  ],
                  ...expenses.map((e) => [
                    when(e.created),
                    e.category,
                    payer(e.partnerId),
                    (e.amount / 100).toFixed(2),
                    e.note,
                  ]),
                ])
              }
            >
              Export expenses
            </button>
          </div>
          <form
            key={revision}
            className="panel stack"
            onSubmit={(e) => {
              const f = values(e);
              save("expense", {
                ...f,
                key: expenseKey,
                amount: rupees(f.amount),
              });
              setExpenseCategory("");
            }}
          >
            <div className="categories" role="group" aria-label="Quick expense categories">
              {expenseTypes.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={expenseCategory === cat}
                  onClick={() => setExpenseCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="toolbar">
              <Field label="Category">
                <input
                  name="category"
                  required
                  maxLength={60}
                  value={expenseCategory}
                  onChange={(e) => setExpenseCategory(e.target.value)}
                  placeholder="Pick above or type category"
                />
              </Field>
            <NumberInput label="Amount (₹)" name="amount" min={0.01} decimal />
            <Field label="Paid by">
              <select name="partnerId">
                <option value="">Stall</option>
                {data.partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Details">
              <input name="note" maxLength={140} />
            </Field>
            <button disabled={busy} className="primary">
              Record expense
            </button>
            </div>
          </form>
          <div className="panel">
            {!expenses.length && <p className="muted">No expenses found.</p>}
            {expenses.map((e) => (
              <div className="record" key={e.id}>
                <small>{when(e.created)}</small>
                <b>{e.category}</b>
                <span className="status">Paid by {payer(e.partnerId)}</span>
                <span className="grow">{e.note}</span>
                <b>{money(e.amount)}</b>
              </div>
            ))}
          </div>
        </>
      )}
      {page === "Audit logs" && (
        <div className="panel">
          {data.logs
            .filter((e) => match(e.actor + e.detail + e.action))
            .map((e) => (
              <div key={e.id} className="record">
                <small>{when(e.created)}</small>
                <b>{e.actor}</b>
                {e.action} · {e.detail}
              </div>
            ))}
        </div>
      )}
      {page === "Customers" && (
        <div className="panel">
          {[...customers]
            .filter(([phone, c]) => match(phone + c.name))
            .map(([phone, c]) => (
              <div className="record" key={phone}>
                <b>{c.name}</b>
                <span className="grow">{phone}</span>
                <span>{c.count} orders</span>
                <b>{money(c.paid)} paid</b>
              </div>
            ))}
        </div>
      )}
      {page === "Staff" && (
        <>
          <div className="panel">
            {data.staff
              .filter((u) => match(u.email + u.role))
              .map((u) => (
                <div className="record" key={u.id}>
                  <b className="grow">{u.email}</b>
                  <span>
                    {u.role} · {u.active ? "Enabled" : "Disabled"}
                  </span>
                  {u.id !== data.me.id && (
                    <button className="secondary" onClick={() => assign(u)}>
                      Manage
                    </button>
                  )}
                </div>
              ))}
          </div>
          {data.ownerLogin && (
            <form
              key={revision}
              className="panel stack"
              onSubmit={(e) => {
                const form = e.currentTarget;
                const f = values(e);
                notice("");
                void run(async () => {
                  if (f.newPassword !== f.confirmPassword)
                    throw Error("New passwords do not match.");
                  if (f.newPassword === f.currentPassword)
                    throw Error("Choose a different new password.");
                  await api("ownerChangePassword", {
                    currentPassword: f.currentPassword,
                    newPassword: f.newPassword,
                  });
                  form.reset();
                  await refresh();
                  reset((r) => r + 1);
                  notice("Password updated");
                });
              }}
            >
              <h3>Admin password</h3>
              <small>
                Use at least 15 characters. Changing the password signs out
                other sessions.
              </small>
              <div className="pair">
                <Field label="Current password">
                  <input
                    name="currentPassword"
                    type="password"
                    required
                    maxLength={256}
                    autoComplete="current-password"
                  />
                </Field>
                <Field label="New password">
                  <input
                    name="newPassword"
                    type="password"
                    required
                    minLength={15}
                    maxLength={256}
                    autoComplete="new-password"
                  />
                </Field>
                <Field label="Confirm new password">
                  <input
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={15}
                    maxLength={256}
                    autoComplete="new-password"
                  />
                </Field>
              </div>
              <button disabled={busy} className="primary self-start">
                Update password
              </button>
            </form>
          )}
        </>
      )}
      {staff && (
        <Modal title="Staff access" close={close}>
          <form
            className="stack"
            onSubmit={(e) => {
              const f = values(e);
              save("staff", { ...f, active: !!f.active });
            }}
          >
            <small>
              {data.demo
                ? "Demo roles stay on this device."
                : "Use an existing, confirmed staff login email."}
            </small>
            <Field label="Email">
              <input
                type="email"
                name="email"
                required
                readOnly={!!staff.email}
                defaultValue={staff.email}
              />
            </Field>
            <Field label="Role">
              <select name="role" defaultValue={staff.role || "kitchen"}>
                <option>admin</option>
                <option>cashier</option>
                <option>kitchen</option>
              </select>
            </Field>
            <label>
              <input
                type="checkbox"
                name="active"
                defaultChecked={staff.active}
              />{" "}
              Enabled
            </label>
            <Notice error={error} />
            <button disabled={busy} className="primary">
              Save access
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
