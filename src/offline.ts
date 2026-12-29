import { api } from "./client";
import { itemLabel, unit, type Board, type Item, type Order } from "./model";

const BOARD_KEY = "lp.offline.board";
const QUEUE_KEY = "lp.offline.queue";
const SEQ_KEY = "lp.offline.seq";

export type QueuedCounterOrder = {
  key: string;
  method: "cash" | "upi";
  items: { id: string; qty: number }[];
  total: number;
  order: Order;
};

export function isOfflineError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (e instanceof TypeError) return true;
  if (
    typeof DOMException !== "undefined" &&
    e instanceof DOMException &&
    (e.name === "TimeoutError" || e.name === "AbortError")
  ) {
    return true;
  }
  const msg = e instanceof Error ? e.message : String(e ?? "");
  return /failed to fetch|load failed|networkerror|timed out|aborted|temporarily unavailable/i.test(
    msg,
  );
}

export function saveBoardCache(board: Board) {
  try {
    localStorage.setItem(BOARD_KEY, JSON.stringify(board));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadBoardCache(): Board | undefined {
  try {
    const raw = localStorage.getItem(BOARD_KEY);
    return raw ? (JSON.parse(raw) as Board) : undefined;
  } catch {
    return undefined;
  }
}

export function loadOfflineQueue(): QueuedCounterOrder[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedCounterOrder[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(queue: QueuedCounterOrder[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors
  }
}

function nextOfflineToken(): string {
  try {
    const n = (Number(localStorage.getItem(SEQ_KEY)) || 0) + 1;
    localStorage.setItem(SEQ_KEY, String(n));
    return "OFF-" + String(n).padStart(3, "0");
  } catch {
    return "OFF-" + String(Date.now() % 1000).padStart(3, "0");
  }
}

export function queueOfflineOrder(params: {
  key: string;
  method: "cash" | "upi";
  items: { id: string; qty: number }[];
  total: number;
  catalogItems: Item[];
}): Order {
  const now = Date.now();
  const token = nextOfflineToken();
  const byId = new Map(params.catalogItems.map((i) => [i.id, i]));
  const lines = params.items.map(({ id, qty }) => {
    const item = byId.get(id);
    return {
      id,
      name: item ? itemLabel(item) : id,
      price: item ? unit(item) : 0,
      qty,
      addon: item?.addon ?? false,
    };
  });
  const order: Order = {
    id: token,
    orderId: token,
    name: "Walk-in (Offline)",
    mobile: "",
    pickup: "",
    instructions: "Saved offline · pending sync",
    total: params.total,
    lines,
    method: params.method,
    reference: "",
    proof: false,
    payment: "Paid",
    stage: "Completed",
    created: now,
    updated: now,
    paidAt: now,
    refundedAt: 0,
    collection: "",
    walkIn: true,
    expiresAt: 0,
  };
  const queue = loadOfflineQueue();
  if (!queue.some((q) => q.key === params.key)) {
    queue.push({
      key: params.key,
      method: params.method,
      items: params.items,
      total: params.total,
      order,
    });
    saveOfflineQueue(queue);
  }
  return order;
}

let syncLock: Promise<{ synced: number; remaining: number }> | null = null;

export async function syncOfflineQueue(): Promise<{
  synced: number;
  remaining: number;
}> {
  if (syncLock) return syncLock;
  syncLock = (async () => {
    const queue = loadOfflineQueue();
    if (!queue.length) return { synced: 0, remaining: 0 };
    const remaining: QueuedCounterOrder[] = [];
    let synced = 0;
    for (let idx = 0; idx < queue.length; idx++) {
      const entry = queue[idx];
      try {
        await api<Order>("counterOrder", {
          key: entry.key,
          method: entry.method,
          items: entry.items,
          total: entry.total,
        });
        synced++;
      } catch (e) {
        if (isOfflineError(e)) {
          remaining.push(...queue.slice(idx));
          break;
        }
        // Keep non-network failures (e.g. out of stock / auth) in queue for review?
        // Actually drop invalid/unrecoverable entries only if not network; better: keep if auth, otherwise drop?
        // Let's keep if auth/session error so re-login can sync it!
        const msg = e instanceof Error ? e.message : "";
        if (/sign in|unauthorized|session/i.test(msg)) {
          remaining.push(...queue.slice(idx));
          break;
        }
      }
    }
    saveOfflineQueue(remaining);
    return { synced, remaining: remaining.length };
  })().finally(() => {
    syncLock = null;
  });
  return syncLock;
}

/** Merges locally queued offline orders and stock deductions into the live or cached board. */
export function withOfflineData(board: Board): Board {
  const queue = loadOfflineQueue();
  if (!queue.length) return board;
  const used = new Map<string, number>();
  for (const q of queue) {
    for (const line of q.items) {
      used.set(line.id, (used.get(line.id) ?? 0) + line.qty);
    }
  }
  return {
    ...board,
    items: board.items.map((item) => {
      const q = used.get(item.id) ?? 0;
      return q > 0 ? { ...item, stock: Math.max(0, item.stock - q) } : item;
    }),
    orders: [...queue.map((q) => q.order).reverse(), ...board.orders],
  };
}
