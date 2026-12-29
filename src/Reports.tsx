import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
} from "recharts";
import { dateIST, money, itemLabel } from "./model";
import { series, summary } from "./accounting";
import { api, csv, useTask } from "./client";
import { Field, Notice, Switch } from "./ui";
import type { PanelProps } from "./Staff";
export default function Reports({ data, page, refresh }: PanelProps) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [group, choose] = useState(page === "Overview" ? "Hourly" : "Daily");
  const { busy, error, run } = useTask();
  const isAdmin = data.me.role === "admin";
  function toggleChannel(field: "open" | "offlineOpen", value: boolean) {
    void run(async () => {
      await api("settings", {
        ...data.config,
        [field]: value,
        ...(field === "open" && value && data.payuConfigured
          ? { online: true }
          : {}),
      });
      await refresh();
    });
  }
  const from = start ? Date.parse(start + "T00:00:00+05:30") : 0;
  const to = end ? Date.parse(end + "T00:00:00+05:30") + 86400000 : Infinity;
  const s = summary(data.orders, data.expenses, from, to);
  const rows = series(data.orders, data.expenses, from, to, group);
  const waitingCount = data.orders.filter((o) =>
    ["Pending payment", "Confirmed", "Preparing"].includes(o.stage),
  ).length;
  const readyCount = data.orders.filter(
    (o) => o.stage === "Ready for pickup",
  ).length;
  const lowStockItems = data.items.filter((i) => i.enabled && i.stock <= 5);
  const dailyMap = new Map<
    string,
    { date: string; orders: number; cash: number; upi: number; online: number; refunds: number; expenses: number }
  >();
  for (const o of data.orders) {
    if (o.paidAt) {
      const d = dateIST(o.paidAt);
      const entry = dailyMap.get(d) || { date: d, orders: 0, cash: 0, upi: 0, online: 0, refunds: 0, expenses: 0 };
      if (o.payment === "Paid") {
        entry.orders += 1;
        if (o.method === "cash") entry.cash += o.total;
        else if (o.method === "upi") entry.upi += o.total;
        else entry.online += o.total;
      } else if (o.method === "cash") {
        entry.cash += o.total;
      } else if (o.method === "upi") {
        entry.upi += o.total;
      } else {
        entry.online += o.total;
      }
      dailyMap.set(d, entry);
    }
    if (o.refundedAt) {
      const d = dateIST(o.refundedAt);
      const entry = dailyMap.get(d) || { date: d, orders: 0, cash: 0, upi: 0, online: 0, refunds: 0, expenses: 0 };
      entry.refunds += o.total;
      dailyMap.set(d, entry);
    }
  }
  for (const e of data.expenses) {
    const d = dateIST(e.created);
    const entry = dailyMap.get(d) || { date: d, orders: 0, cash: 0, upi: 0, online: 0, refunds: 0, expenses: 0 };
    entry.expenses += e.amount;
    dailyMap.set(d, entry);
  }
  const dailyRows = [...dailyMap.values()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5);
  const chartRows = rows.map((r) => ({
    ...r,
    Profit: Math.round((r.Sales - r.Refunds - r.Expenses) * 100) / 100,
  }));
  const netIncome = { cash: 0, upi: 0, online: 0, razorpay: 0 };
  const itemStats = new Map<string, { name: string; qty: number; revenue: number }>();
  let paidOrderCount = 0;
  let completedPaidCount = 0;
  for (const o of data.orders) {
    if (o.payment !== "Paid" || !o.paidAt || o.paidAt < from || o.paidAt >= to) continue;
    paidOrderCount += 1;
    if (o.stage === "Completed") completedPaidCount += 1;
    netIncome[o.method] += o.total;
    for (const l of o.lines) {
      const cur = itemStats.get(l.name) || { name: l.name, qty: 0, revenue: 0 };
      cur.qty += l.qty;
      cur.revenue += l.qty * l.price;
      itemStats.set(l.name, cur);
    }
  }
  const itemRows = [...itemStats.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);
  const netSalesTotal = itemRows.reduce((n, i) => n + i.revenue, 0);
  const avgPaidOrder = paidOrderCount ? Math.round(netSalesTotal / paidOrderCount) : 0;
  const topChart = itemRows.slice(0, 7).map((item) => ({
    name: item.name.length > 20 ? item.name.slice(0, 19) + "…" : item.name,
    Sold: item.qty,
  }));
  const paymentPie = [
    { name: "Cash", value: Math.round(netIncome.cash) / 100, color: "#321c12" },
    { name: "UPI", value: Math.round(netIncome.upi) / 100, color: "#ef5318" },
    {
      name: "Online",
      value: Math.round(netIncome.online + netIncome.razorpay) / 100,
      color: "#ffba38",
    },
  ].filter((d) => d.value > 0);
  const metrics = Object.entries({
    "Net revenue": money(s.net),
    "Net profit": money(s.profit),
    "Gross paid": money(s.verified),
    "Paid orders": paidOrderCount,
    "Food sales": money(netSalesTotal),
    Refunds: money(s.refunds),
    Expenses: money(s.costs),
    Cash: money(netIncome.cash),
    UPI: money(netIncome.upi),
    Online: money(netIncome.online),
    Razorpay: money(netIncome.razorpay),
    ["Pending (" + s.pendingCount + ")"]: money(s.pending),
    Completed: completedPaidCount,
    "Average order": money(avgPaidOrder),
    "Best seller": itemRows[0]?.name || "—",
  });
  function download() {
    csv(page, [
      ["LIVE PAROTTA", page, group, start || "Beginning", end || "Present"],
      ...metrics,
      [],
      [
        "Period (IST)",
        "Verified INR",
        "Refunds INR",
        "Expenses INR",
        "Net profit INR",
      ],
      ...rows.map((r) => [
        r.period,
        r.Sales,
        r.Refunds,
        r.Expenses,
        (r.Sales - r.Refunds - r.Expenses).toFixed(2),
      ]),
      [],
      ["Item", "Quantity sold"],
      ...s.top,
    ]);
  }
  return (
    <div className="stack">
      <div className="toolbar">
        <Field label="From">
          <input
            type="date"
            value={start}
            max={end}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="To">
          <input
            type="date"
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
        <Field label="Group by">
          <select value={group} onChange={(e) => choose(e.target.value)}>
            {["Hourly", "Daily", "Weekly"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Field>
        <button
          className="secondary"
          onClick={() => {
            const day = dateIST(Date.now());
            setStart(day);
            setEnd(day);
            choose("Hourly");
          }}
        >
          Today
        </button>
        <button
          className="secondary"
          onClick={() => {
            const now = Date.now();
            setStart(dateIST(now - 2 * 86400000));
            setEnd(dateIST(now));
            choose("Daily");
          }}
        >
          Last 3 days
        </button>
        <button
          className="secondary"
          onClick={() => {
            setStart("");
            setEnd("");
          }}
        >
          All dates
        </button>
        <button className="primary" onClick={download}>
          Export CSV
        </button>
      </div>
      <div className="metrics">
        {(page === "Overview"
          ? metrics.filter(([name]) =>
              [
                "Net revenue",
                "Net profit",
                "Paid orders",
                "Cash",
                "UPI",
                "Online",
                "Razorpay",
                "Best seller",
              ].includes(name),
            )
          : metrics
        ).map(([name, value]) => (
          <section key={name} className="panel">
            <small>{name}</small>
            <h3>{value}</h3>
          </section>
        ))}
      </div>
      {page === "Overview" && (
        <div className="panel stack">
          <div className="row flex-wrap">
            <h3>Action needed &amp; Day-by-Day Tally</h3>
            <div className="toolbar">
              {isAdmin ? (
                <>
                  <Switch
                    label="Online orders"
                    value={data.config.open}
                    onChange={(v) => toggleChannel("open", v)}
                  />
                  <Switch
                    label="Offline orders"
                    value={data.config.offlineOpen}
                    onChange={(v) => toggleChannel("offlineOpen", v)}
                  />
                </>
              ) : (
                <>
                  <span className="status">
                    Online: {data.config.open ? "Open" : "Paused"}
                  </span>
                  <span className="status">
                    Offline: {data.config.offlineOpen ? "Open" : "Paused"}
                  </span>
                </>
              )}
            </div>
          </div>
          <Notice error={error} />
          <small>
            Online orders accept PayU, Razorpay and Cash at stall. Offline
            orders accept Cash at stall and UPI QR.
          </small>
          {busy && <small>Updating order settings…</small>}
          <div className="toolbar">
            <span className={waitingCount ? "hint" : "status"}>
              <b>{waitingCount}</b> to prepare / confirm
            </span>
            <span className={readyCount ? "hint" : "status"}>
              <b>{readyCount}</b> ready for pickup
            </span>
            <span className={s.pendingCount ? "hint" : "status"}>
              <b>{money(s.pending)}</b> pending ({s.pendingCount})
            </span>
            <span className={lowStockItems.length ? "warning" : "status"}>
              <b>{lowStockItems.length}</b> low stock
            </span>
          </div>
          {dailyRows.length > 0 && (
            <div className="overflow-auto">
              <table className="w-full text-left whitespace-nowrap">
                <thead>
                  <tr>
                    <th className="p-2">Day (IST)</th>
                    <th className="p-2">Paid Orders</th>
                    <th className="p-2">Cash</th>
                    <th className="p-2">UPI</th>
                    <th className="p-2">Online</th>
                    <th className="p-2">Expenses</th>
                    <th className="p-2">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyRows.map((d) => {
                    const gross = d.cash + d.upi + d.online;
                    return (
                      <tr key={d.date} className="border-t border-[#e9dfd3]">
                        <td className="p-2">
                          <b>{d.date}</b>
                        </td>
                        <td className="p-2">{d.orders}</td>
                        <td className="p-2">{money(d.cash)}</td>
                        <td className="p-2">{money(d.upi)}</td>
                        <td className="p-2">{money(d.online)}</td>
                        <td className="p-2">{money(d.expenses)}</td>
                        <td className="p-2">
                          <b>{money(gross - d.refunds - d.expenses)}</b>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="toolbar">
            {[
              "Pending payment",
              "Confirmed",
              "Preparing",
              "Ready for pickup",
            ].map((stage) => (
              <span key={stage}>
                <b>{data.orders.filter((o) => o.stage === stage).length}</b>{" "}
                {stage.toLowerCase()}
              </span>
            ))}
          </div>
          <p className="muted">
            {data.items
              .filter((i) => i.enabled && i.stock <= 5)
              .map((i) => itemLabel(i) + " (" + i.stock + " left)")
              .join(" · ") || "No items running low"}
          </p>
        </div>
      )}
      <div className="pair">
        <div className="panel stack">
          <h3>Payment Split · INR</h3>
          {paymentPie.length ? (
            <>
              <ResponsiveContainer width="100%" height={230}>
                <PieChart>
                  <Pie
                    data={paymentPie}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={86}
                    paddingAngle={3}
                  >
                    {paymentPie.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => "₹" + Number(v).toLocaleString("en-IN")} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
              <div className="toolbar">
                {paymentPie.map((p) => (
                  <span key={p.name} className="status">
                    <b>{p.name}:</b> ₹{p.value.toLocaleString("en-IN")}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <div className="empty">No paid orders in this period.</div>
          )}
        </div>
        <div className="panel stack">
          <h3>Top Selling Dishes · Qty</h3>
          {topChart.length ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={topChart} layout="vertical" margin={{ left: 10, right: 18 }}>
                <CartesianGrid stroke="#f0e6d7" horizontal={false} />
                <XAxis type="number" fontSize={12} allowDecimals={false} />
                <YAxis type="category" dataKey="name" width={130} fontSize={11} />
                <Tooltip />
                <Bar dataKey="Sold" fill="#ef5318" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="empty">Awaiting verified sales.</div>
          )}
        </div>
      </div>

      <div className="panel stack">
        <h3>{group} Sales vs Expenses vs Profit · INR</h3>
        {chartRows.length ? (
          <ResponsiveContainer width="100%" height={285}>
            <BarChart data={chartRows}>
              <CartesianGrid stroke="#f0e6d7" vertical={false} />
              <XAxis dataKey="period" fontSize={12} />
              <YAxis fontSize={12} />
              <Tooltip />
              <Legend />
              <Bar dataKey="Sales" fill="#ef5318" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Expenses" fill="#ffba38" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Refunds" fill="#6c4027" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Profit" fill="#198348" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="empty">
            No verified sales, refunds or expenses in this period.
          </div>
        )}
        <small>
          All times are IST. Sales use the verification date. Refunds and
          expenses use their recording date. Order counts and outstanding
          amounts use the order date.
        </small>
      </div>
      {page === "Reports" && (
        <div className="panel overflow-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead>
              <tr>
                {[
                  "Period (IST)",
                  "Verified",
                  "Refunds",
                  "Expenses",
                  "Profit",
                ].map((h) => (
                  <th className="p-3" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const profit = row.Sales - row.Refunds - row.Expenses;
                return (
                  <tr key={row.period} className="border-t border-[#e9dfd3]">
                    <td className="p-3">
                      <b>{row.period}</b>
                    </td>
                    <td className="p-3">{money(Math.round(row.Sales * 100))}</td>
                    <td className="p-3">{money(Math.round(row.Refunds * 100))}</td>
                    <td className="p-3">{money(Math.round(row.Expenses * 100))}</td>
                    <td className={"p-3 " + (profit >= 0 ? "green" : "low")}>
                      <b>{money(Math.round(profit * 100))}</b>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel stack overflow-auto">
        <h3>Item-wise Sales &amp; Revenue</h3>
        {itemRows.length ? (
          <table className="w-full text-left whitespace-nowrap">
            <thead>
              <tr>
                <th className="p-2">Dish</th>
                <th className="p-2">Qty Sold</th>
                <th className="p-2">Revenue</th>
                <th className="p-2">Share</th>
              </tr>
            </thead>
            <tbody>
              {itemRows.map((item) => (
                <tr key={item.name} className="border-t border-[#e9dfd3]">
                  <td className="p-2">
                    <b>{item.name}</b>
                  </td>
                  <td className="p-2">{item.qty}</td>
                  <td className="p-2">
                    <b>{money(item.revenue)}</b>
                  </td>
                  <td className="p-2 muted">
                    {netSalesTotal
                      ? Math.round((item.revenue / netSalesTotal) * 100) + "%"
                      : "0%"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <small>Awaiting verified sales</small>
        )}
      </div>
    </div>
  );
}
