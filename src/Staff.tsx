import { useEffect, useState, lazy, Suspense, type FormEvent } from "react";
import { LogOut, PanelLeft, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { api, authClient, connected, useLive, useTask } from "./client";
import {
  isOfflineError,
  loadBoardCache,
  loadOfflineQueue,
  saveBoardCache,
  syncOfflineQueue,
  withOfflineData,
} from "./offline";
import { Brand, Field, Notice, StallFooter } from "./ui";
import type { Board } from "./model";
import "./staff.css";
const Operations = lazy(() => import("./Operations"));
const Shares = lazy(() => import("./Shares"));
const Settings = lazy(() => import("./Settings"));
const Reports = lazy(() => import("./Reports"));
export type PanelProps = {
  data: Board;
  page: string;
  refresh: () => Promise<void>;
};
const dailyPages = [
  "Overview",
  "Live orders",
  "Offline orders",
  "Payments",
  "Offers & Combos",
  "Menu & Stock",
  "Expenses",
  "Reports",
];
const adminPages = [
  "Website settings",
  "Staff",
  "Share management",
  "Customers",
  "Audit logs",
];
const pages = [...dailyPages, ...adminPages];
export default function Staff() {
  const [signed, set] = useState(false);
  type Mode = "activate" | "login" | "demo" | "signed" | "unavailable";
  const [mode, setMode] = useState<Mode>();
  const { run, error, busy } = useTask();
  useEffect(() => {
    let off: (() => void) | undefined,
      active = true;
    void run(async () => {
      if (!connected) {
        const state = await api<{ mode: Mode }>("staffSession");
        if (active) setMode(state.mode);
      } else {
        const client = await authClient();
        if (active) off = client.observe(set);
      }
    });
    return () => {
      active = false;
      off?.();
    };
  }, []);
  if (!connected && (!mode || mode === "unavailable")) {
    if (error && loadBoardCache() && isOfflineError({ message: error })) {
      return (
        <Dashboard
          demo={false}
          signOut={() => setMode("login")}
        />
      );
    }
    return (
      <main className="loading">
        <div className="panel stack">
          <Brand />
          {error ? (
            <>
              <Notice error={error} />
              <button className="primary" onClick={() => location.reload()}>
                Retry
              </button>
            </>
          ) : mode === "unavailable" ? (
            <>
              <h2>Staff sign-in needs setup</h2>
              <p>
                The admin setup code is missing or expired. Request a new code
                from the stall owner.
              </p>
              <a className="secondary" href="/">
                Back to menu
              </a>
            </>
          ) : (
            <p>Loading stall…</p>
          )}
        </div>
      </main>
    );
  }
  const activate = mode === "activate";
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      if (!connected) {
        if (activate && form.get("password") !== form.get("confirm"))
          throw Error("Passwords do not match.");
        await api(activate ? "ownerActivate" : "ownerLogin", {
          email: form.get("email"),
          password: form.get("password"),
          code: form.get("code"),
        });
        setMode("signed");
        return;
      }
      try {
        await (
          await authClient()
        ).login(String(form.get("email")), String(form.get("password")));
      } catch {
        throw Error("Unable to sign in. Check your email and password.");
      }
    });
  }
  return signed || mode === "demo" || mode === "signed" ? (
    <Dashboard
      demo={mode === "demo"}
      signOut={() => setMode("login")}
    />
  ) : (
    <main className="loading staff-login">
      <form className="panel stack text-left" onSubmit={login}>
        <Brand />
        <div>
          <h2>
            {activate
              ? "Set up admin login"
              : connected
                ? "Staff sign in"
                : "Admin sign in"}
          </h2>
          {activate && (
            <p>
              Use your one-time setup code to create a password for this stall.
            </p>
          )}
        </div>
        <Field label="Email">
          <input type="email" name="email" autoComplete="email" required />
        </Field>
        {activate && (
          <Field label="One-time setup code">
            <input
              name="code"
              type="password"
              required
              autoComplete="one-time-code"
              maxLength={128}
            />
          </Field>
        )}
        <Field label={activate ? "New password" : "Password"}>
          <input
            name="password"
            type="password"
            minLength={activate ? 15 : undefined}
            maxLength={256}
            autoComplete={activate ? "new-password" : "current-password"}
            required
          />
        </Field>
        {activate && (
          <>
            <small>Use at least 15 characters. A passphrase works well.</small>
            <Field label="Confirm password">
              <input
                name="confirm"
                type="password"
                required
                autoComplete="new-password"
                maxLength={256}
              />
            </Field>
          </>
        )}
        <Notice error={error} />
        <button className="primary" disabled={busy}>
          {busy
            ? "Please wait…"
            : activate
              ? "Create password and sign in"
              : "Sign in"}
        </button>
        <a className="link text-center" href="/">
          Back to menu
        </a>
      </form>
    </main>
  );
}
function Dashboard({
  demo,
  signOut,
}: {
  demo: boolean;
  signOut: () => void;
}) {
  const { data: liveData, error, refresh } = useLive<Board>("staff", () =>
    api("board", { kitchen: false }),
  );
  const [cachedBoard, setCachedBoard] = useState<Board | undefined>(() =>
    loadBoardCache(),
  );
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [queued, setQueued] = useState(() => loadOfflineQueue().length);
  const [syncing, setSyncing] = useState(false);
  const [view, go] = useState("");
  const [mobile, show] = useState(false);
  const { run, error: logoutError, busy } = useTask();

  useEffect(() => {
    if (liveData) {
      saveBoardCache(liveData);
      setCachedBoard(liveData);
    }
  }, [liveData]);

  const runSync = async () => {
    if (syncing || (typeof navigator !== "undefined" && !navigator.onLine))
      return;
    const count = loadOfflineQueue().length;
    setQueued(count);
    if (!count) return;
    setSyncing(true);
    try {
      const res = await syncOfflineQueue();
      setQueued(res.remaining);
      if (res.synced > 0) void refresh();
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void runSync();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const timer = setInterval(() => {
      setQueued(loadOfflineQueue().length);
      if (navigator.onLine && loadOfflineQueue().length > 0) {
        void runSync();
      }
    }, 5000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearInterval(timer);
    };
  }, []);

  const rawData = liveData ?? (cachedBoard ? cachedBoard : undefined);
  const data = rawData ? withOfflineData(rawData) : undefined;
  const offlineActive = !online || (!!error && !liveData && isOfflineError({ message: error }));

  const logout = () =>
    void run(async () => {
      if (demo) location.assign("/");
      else if (connected) await (await authClient()).logout();
      else {
        await api("ownerLogout");
        signOut();
      }
    });
  if (!data || (error && !cachedBoard))
    return (
      <div className="loading">
        <Brand />
        <Notice error={error} />
        <Notice error={logoutError} />
        {error ? (
          <>
            <button className="primary" onClick={refresh}>
              Retry
            </button>
            <button onClick={logout}>Sign out</button>
          </>
        ) : (
          <p>Loading stall…</p>
        )}
      </div>
    );
  const allowed =
    data.me.role === "admin"
      ? pages
      : ["Live orders", "Offline orders", "Payments"];
  const page = allowed.includes(view) ? view : allowed[0];
  const Panel = [
    "Live orders",
    "Offline orders",
    "Payments",
  ].includes(page)
    ? Operations
    : ["Reports", "Overview"].includes(page)
      ? Reports
      : page === "Share management"
        ? Shares
        : Settings;
  const navGroups =
    data.me.role === "admin"
      ? [
          { label: "Stall work", items: dailyPages },
          { label: "Setup & records", items: adminPages },
        ]
      : [{ label: "Stall work", items: allowed }];
  return (
    <div className="dashboard">
        <aside className={mobile ? "expanded" : ""}>
          <Brand logo={data.config.logo} />
          <nav>
            {navGroups.map((group) => (
              <div className="nav-group" key={group.label}>
                <small className="nav-heading">{group.label}</small>
                {group.items.map((p) => (
                  <button
                    key={p}
                    aria-pressed={page === p}
                    onClick={() => {
                      go(p);
                      show(false);
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </aside>
      <main className="workspace">
        <div className="row staff-title">
          <div className="flex gap-3 items-center">
            <button
              className="icon open-nav"
              aria-label="Toggle navigation"
              onClick={() => show(!mobile)}
            >
              <PanelLeft />
            </button>
            <h2>{page}</h2>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {data.demo && <small>Local demo</small>}
            <a href="/" className="link">
              Menu
            </a>
            <button title="Refresh" className="icon" onClick={refresh}>
              <RefreshCw size={17} />
            </button>
            <button
              title={demo ? "Exit demo" : "Sign out"}
              disabled={busy}
              className="icon"
              onClick={logout}
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
        <Notice error={logoutError} />
        {(offlineActive || queued > 0) && (
          <div
            className="panel row flex-wrap no-print"
            style={{
              background: offlineActive ? "#fff5e6" : "#eef6ff",
              borderColor: offlineActive ? "#f59e0b" : "#3b82f6",
            }}
          >
            <span className="flex items-center gap-2">
              {offlineActive ? <WifiOff size={17} /> : <Wifi size={17} />}
              <b>
                {offlineActive
                  ? "Offline Mode"
                  : syncing
                    ? "Syncing offline orders…"
                    : "Back online"}
              </b>
              <span>
                {offlineActive
                  ? "Counter orders (Cash / UPI) save locally and auto-sync when internet returns."
                  : `${queued} offline order${queued === 1 ? "" : "s"} waiting to sync.`}
              </span>
              {queued > 0 && (
                <small className="tag">{queued} queued</small>
              )}
            </span>
            {queued > 0 && online && (
              <button
                className="secondary"
                disabled={syncing}
                onClick={() => void runSync()}
              >
                {syncing ? "Syncing…" : "Sync now"}
              </button>
            )}
          </div>
        )}
        {mobile && (
          <button
            className="scrim"
            onClick={() => show(false)}
            aria-label="Close navigation"
          />
        )}
        <Suspense fallback={<p>Loading…</p>}>
          <Panel key={page} data={data} page={page} refresh={refresh} />
        </Suspense>
        <StallFooter
          config={data.config}
          demo={data.demo}
          className="staff-footer no-print"
        >
          <a href="/">Menu</a>
        </StallFooter>
      </main>
    </div>
  );
}
