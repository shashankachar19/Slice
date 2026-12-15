"use client";

import { AnimatePresence, motion, useMotionValue, useSpring } from "framer-motion";
import { Suspense, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import QRCode from "react-qr-code";

type ScanItem = {
  id: string;
  name: string;
  quantity: number;
  unit_price: number;
  cost: number;
  category?: "veg" | "non_veg" | "drinks" | "other";
};

type Summary = {
  item_subtotal?: number;
  extra_charges?: number;
  grand_total: number;
  claimed_total: number;
  unclaimed_total: number;
  users: Record<
    string,
    {
      user_name: string;
      base_total?: number;
      extra_share?: number;
      total: number;
      items: { item_id: string; quantity: number; amount: number; name: string }[];
    }
  >;
};

type LobbyStateResponse = {
  receipt_image?: string | null;
};

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://127.0.0.1:8000";
const HOST_UPI_ID = (process.env.NEXT_PUBLIC_HOST_UPI_ID || "").trim();

function mergeItemsById(prev: ScanItem[], incoming: ScanItem[]): ScanItem[] {
  const map = new Map<string, ScanItem>();
  for (const item of prev || []) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of incoming || []) {
    if (item?.id) map.set(item.id, item);
  }
  const values = Array.from(map.values());
  values.sort((a, b) => {
    const an = Number(String(a.id || "").replace(/^itm_/, ""));
    const bn = Number(String(b.id || "").replace(/^itm_/, ""));
    if (Number.isFinite(an) && Number.isFinite(bn)) return bn - an;
    return String(b.id || "").localeCompare(String(a.id || ""));
  });
  return values;
}

function MagneticButton({
  children,
  className = "",
  onClick,
  disabled,
  type = "button",
  title,
}: {
  children: ReactNode;
  className?: string;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
  title?: string;
}) {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 220, damping: 18 });
  const sy = useSpring(my, { stiffness: 220, damping: 18 });
  const [pulseTick, setPulseTick] = useState(0);
  return (
    <motion.button
      type={type}
      title={title}
      disabled={disabled}
      className={className}
      style={{ x: sx, y: sy }}
      whileTap={{ scale: 0.95 }}
      animate={{ scale: pulseTick > 0 ? [1, 0.95, 1.05, 1] : 1 }}
      transition={{ duration: 0.28 }}
      onMouseMove={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        mx.set((e.clientX - (r.left + r.width / 2)) * 0.08);
        my.set((e.clientY - (r.top + r.height / 2)) * 0.08);
      }}
      onMouseLeave={() => {
        mx.set(0);
        my.set(0);
      }}
      onClick={(e) => {
        setPulseTick((v) => v + 1);
        onClick?.(e);
      }}
    >
      {children}
    </motion.button>
  );
}

function categoryClass(category?: ScanItem["category"]): string {
  if (category === "veg") return "category-chip category-veg";
  if (category === "non_veg") return "category-chip category-nonveg";
  if (category === "drinks") return "category-chip category-drinks";
  return "category-chip category-other";
}

function resolveItemCost(qtyRaw: string | number, unitRaw: string | number, costRaw: string | number): number {
  const qty = Number(qtyRaw);
  const unit = Number(unitRaw);
  const explicitCost = Number(costRaw);
  if (Number.isFinite(qty) && Number.isFinite(unit) && qty > 0 && unit > 0) {
    return Number((qty * unit).toFixed(2));
  }
  if (Number.isFinite(explicitCost) && explicitCost > 0) {
    return Number(explicitCost.toFixed(2));
  }
  return 0;
}

function JoinPageContent() {
  const search = useSearchParams();
  const [lobbyId, setLobbyId] = useState(search.get("lobby_id") || "");
  const [passcode, setPasscode] = useState(search.get("passcode") || "");
  const [userName, setUserName] = useState("");
  const [userId, setUserId] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [items, setItems] = useState<ScanItem[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [status, setStatus] = useState("Join lobby to start claiming");
  const [itemFilter, setItemFilter] = useState<"all" | "unclaimed" | "partial" | "claimed">("all");
  const [billImage, setBillImage] = useState<string | null>(null);
  const [isBillViewerOpen, setIsBillViewerOpen] = useState(false);
  const [isTotalModalOpen, setIsTotalModalOpen] = useState(false);
  const [isSettled, setIsSettled] = useState(false);
  const [claimConfirm, setClaimConfirm] = useState<{
    item: ScanItem;
    quantity: number;
    label: string;
  } | null>(null);
  const [showAddItem, setShowAddItem] = useState(false);
  const [addDraft, setAddDraft] = useState({
    name: "",
    quantity: "1",
    unit_price: "0",
    cost: "0",
    category: "other",
    other_subcategory: "",
  });

  const claimsByItem = useMemo(() => {
    const map: Record<string, { total: number; mine: number; others: Array<{ id: string; name: string; quantity: number }> }> = {};
    if (!summary) return map;
    for (const [uid, u] of Object.entries(summary.users || {})) {
      for (const row of u.items || []) {
        const qty = Number(row.quantity || 0);
        if (!map[row.item_id]) map[row.item_id] = { total: 0, mine: 0, others: [] };
        map[row.item_id].total += qty;
        if (uid === userId) {
          map[row.item_id].mine += qty;
        } else if (qty > 0) {
          const existing = map[row.item_id].others.find((x) => x.id === uid);
          if (existing) existing.quantity += qty;
          else map[row.item_id].others.push({ id: uid, name: u.user_name, quantity: qty });
        }
      }
    }
    return map;
  }, [summary, userId]);

  const myBaseTotal = useMemo(() => {
    if (!summary || !userId) return 0;
    const u = summary.users?.[userId];
    if (!u) return 0;
    if (typeof u.base_total === "number") return Number(u.base_total);
    return (u.items || []).reduce((acc, it) => acc + Number(it.amount || 0), 0);
  }, [summary, userId]);

  const myExtraShare = useMemo(() => {
    if (!summary || !userId) return 0;
    const u = summary.users?.[userId];
    if (!u) return 0;
    if (typeof u.extra_share === "number") return Number(u.extra_share);
    return Math.max(0, Number(u.total || 0) - myBaseTotal);
  }, [summary, userId, myBaseTotal]);

  const myTotal = useMemo(() => {
    if (!summary || !userId) return 0;
    return Number(summary.users?.[userId]?.total || 0);
  }, [summary, userId]);

  const upiString = useMemo(() => {
    const amt = Number(myTotal).toFixed(2);
    if (HOST_UPI_ID) {
      return `upi://pay?pa=${encodeURIComponent(HOST_UPI_ID)}&pn=SliceHost&am=${amt}&cu=INR`;
    }
    return `slice-demo://settle?host=SliceDemoHost&am=${amt}&cu=INR`;
  }, [myTotal]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (itemFilter === "all") return true;
      const claim = claimsByItem[item.id] || { total: 0, mine: 0, others: [] };
      const qty = Number(item.quantity || 0);
      const claimed = Number(claim.total || 0);
      if (itemFilter === "unclaimed") return claimed <= 0;
      if (itemFilter === "claimed") return claimed >= qty && qty > 0;
      return claimed > 0 && claimed < qty;
    });
  }, [items, itemFilter, claimsByItem]);

  async function loadItems() {
    if (!lobbyId || !passcode) return;
    const ts = Date.now();
    const res = await fetch(
      `${API_BASE}/lobby/${lobbyId}/items?t=${ts}`,
      { cache: "no-store", headers: { "X-Lobby-Passcode": passcode } }
    );
    if (!res.ok) return;
    const data = await res.json();
    setItems((prev) => mergeItemsById(prev, data.items || []));
  }

  async function loadLobbyState() {
    if (!lobbyId || !passcode) return;
    const ts = Date.now();
    const res = await fetch(
      `${API_BASE}/lobby/${lobbyId}?t=${ts}`,
      { cache: "no-store", headers: { "X-Lobby-Passcode": passcode } }
    );
    if (!res.ok) return;
    const data = (await res.json()) as LobbyStateResponse;
    setBillImage(data.receipt_image || null);
  }

  async function refreshSummary() {
    if (!lobbyId || !passcode) return;
    const ts = Date.now();
    const res = await fetch(
      `${API_BASE}/lobby/${lobbyId}/summary?t=${ts}`,
      { cache: "no-store", headers: { "X-Lobby-Passcode": passcode } }
    );
    if (!res.ok) return;
    const data = (await res.json()) as Summary;
    setSummary(data);
  }

  async function joinLobby() {
    if (joining) return;
    if (!lobbyId || !passcode || !userName.trim()) {
      setStatus("Enter lobby ID, passcode, and your name");
      return;
    }
    setJoining(true);
    try {
      const res = await fetch(`${API_BASE}/lobby/${lobbyId}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_name: userName.trim(), lobby_passcode: passcode }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setStatus(err.detail || "Join failed");
        return;
      }
      const data = await res.json();
      setUserId(data.user_id);
      setSessionToken(data.session_token || "");
      setJoined(true);
      setStatus(`Joined as ${data.user_name}`);
      localStorage.setItem(`slice_join_user_${lobbyId}`, JSON.stringify(data));
      await loadItems();
      await refreshSummary();
      await loadLobbyState();
    } catch {
      setStatus("Join failed");
    } finally {
      setJoining(false);
    }
  }

  async function claimItem(item: ScanItem) {
    if (!lobbyId || !passcode || !userId) {
      setStatus("Join the lobby first to claim items");
      return;
    }
    const now = claimsByItem[item.id] || { total: 0, mine: 0, others: [] };
    const next = now.mine >= item.quantity ? 0 : Math.min(now.mine + 1, item.quantity);
    const actionLabel = next === 0 ? "unclaim" : `set claim to ${next}`;
    setClaimConfirm({ item, quantity: next, label: actionLabel });
  }

  async function confirmClaimAction() {
    if (!claimConfirm || !lobbyId || !passcode || !userId) return;
    const { item, quantity: next } = claimConfirm;
    setClaimConfirm(null);
    if ("vibrate" in navigator) navigator.vibrate(10);

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sessionToken) headers["Authorization"] = `Bearer ${sessionToken}`;

    const res = await fetch(`${API_BASE}/claim-item`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        lobby_id: lobbyId,
        user_id: userId,
        item_id: item.id,
        quantity: next,
        lobby_passcode: passcode,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus(err.error || err.detail || "Claim failed");
      await refreshSummary();
      return;
    }
    setStatus(`${item.name}: ${next}/${item.quantity}`);
    await refreshSummary();
  }

  async function settleMyShare() {
    setIsSettled(true);
    try {
      const confettiMod = await import("canvas-confetti");
      const confetti = confettiMod.default;
      confetti({
        particleCount: 120,
        spread: 72,
        startVelocity: 36,
        scalar: 1.0,
        origin: { y: 0.65 },
        colors: ["#f59e0b", "#fbbf24"],
      });
    } catch {
      // Confetti is optional for this interaction.
    }
  }

  async function addMissingItem() {
    if (!lobbyId || !passcode || !userId) return;
    const qty = Number(addDraft.quantity);
    const unit = Number(addDraft.unit_price);
    const cost = resolveItemCost(addDraft.quantity, addDraft.unit_price, addDraft.cost);
    if (!addDraft.name.trim() || !(Number.isFinite(qty) && qty > 0) || cost <= 0) {
      setStatus("Enter valid name, quantity, and price/cost");
      return;
    }
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sessionToken) headers["Authorization"] = `Bearer ${sessionToken}`;

    const res = await fetch(`${API_BASE}/lobby/${lobbyId}/item-add`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        lobby_passcode: passcode,
        actor_user_id: userId,
        name: addDraft.name,
        quantity: qty,
        unit_price: unit,
        cost,
        category: addDraft.category,
        other_subcategory: addDraft.category === "other" ? (addDraft.other_subcategory || null) : null,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setStatus(err.detail || "Add item failed");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (data?.item?.id) {
      setItems((prev) => {
        const without = prev.filter((it) => it.id !== data.item.id);
        return [data.item, ...without];
      });
    }
    setAddDraft({
      name: "",
      quantity: "1",
      unit_price: "0",
      cost: "0",
      category: "other",
      other_subcategory: "",
    });
    setShowAddItem(false);
    setStatus("Missing item added");
    await loadItems();
    await refreshSummary();
  }

  useEffect(() => {
    const pLobby = search.get("lobby_id");
    const pPass = search.get("passcode");
    if (pLobby && !lobbyId) setLobbyId(pLobby);
    if (pPass && !passcode) setPasscode(pPass);
    if (pPass && typeof window !== "undefined") {
      const u = new URL(window.location.href);
      u.searchParams.delete("passcode");
      window.history.replaceState({}, "", u.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isTotalModalOpen) setIsSettled(false);
  }, [isTotalModalOpen]);

  useEffect(() => {
    if (!lobbyId || !passcode) return;
    loadItems();
    refreshSummary();
    loadLobbyState();
    const saved = localStorage.getItem(`slice_join_user_${lobbyId}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setUserId(parsed.user_id || "");
        setUserName(parsed.user_name || "");
        setSessionToken(parsed.session_token || "");
        setJoined(Boolean(parsed.user_id));
      } catch {
        // ignore parse errors
      }
    }
    const t = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadItems();
        refreshSummary();
      }
    }, 4000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        loadItems();
        refreshSummary();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lobbyId, passcode]);

  return (
    <main className={`mx-auto max-w-3xl overflow-x-hidden p-4 md:p-6 ${joined ? "pb-32 md:pb-10" : ""}`}>
      <header className="glass mb-4 flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white md:text-2xl">Slice Lobby</h1>
          <p className="text-sm text-slate-300">Join and claim your items</p>
        </div>
        <div className="status-pill max-w-full truncate">{status}</div>
      </header>

      {!joined ? (
        <section className="glass mb-4 space-y-3 p-4">
          <input
            className="field-input"
            placeholder="Lobby ID"
            value={lobbyId}
            onChange={(e) => setLobbyId(e.target.value)}
          />
          <input
            className="field-input"
            placeholder="Passcode"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
          />
          <input
            className="field-input"
            placeholder="Your name"
            value={userName}
            onChange={(e) => setUserName(e.target.value)}
          />
          <MagneticButton onClick={joinLobby} disabled={joining} className="btn-primary w-full">
            {joining ? "Joining..." : "Join Lobby"}
          </MagneticButton>
        </section>
      ) : (
        <section className="glass mb-4 flex items-center justify-between p-3 text-sm">
          <div className="text-slate-200">
            Joined as <span className="font-semibold">{userName}</span>
          </div>
          <button
            type="button"
            className="btn-secondary rounded-full px-3 py-1 text-xs"
            onClick={() => {
              setJoined(false);
              setUserId("");
              setStatus("Switch user if needed");
            }}
          >
            Switch User
          </button>
        </section>
      )}

      <section className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="glass p-3">
          <p className="text-slate-400">Grand</p>
          <p className="font-semibold">Rs {(summary?.grand_total || 0).toFixed(2)}</p>
        </div>
        <div className="glass p-3">
          <p className="text-slate-400">Claimed</p>
          <p className="font-semibold">Rs {(summary?.claimed_total || 0).toFixed(2)}</p>
        </div>
        <div className="glass p-3">
          <p className="text-slate-400">Left</p>
          <p className="font-semibold">Rs {(summary?.unclaimed_total || 0).toFixed(2)}</p>
        </div>
      </section>

      <div className="mb-3 flex flex-wrap gap-2">
        {[
          { key: "all", label: "All" },
          { key: "unclaimed", label: "Unclaimed" },
          { key: "partial", label: "Partially Claimed" },
          { key: "claimed", label: "Fully Claimed" },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setItemFilter(tab.key as "all" | "unclaimed" | "partial" | "claimed")}
            className={
              itemFilter === tab.key
                ? "rounded-full border border-emerald-300/60 bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-200"
                : "rounded-full border border-white/10 bg-slate-900/60 px-3 py-1 text-xs text-slate-300"
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {joined && (
        <section className="glass mb-3 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-100">Add Missing Item</p>
            <button
              type="button"
              className="btn-secondary rounded-full px-3 py-1 text-xs"
              onClick={() => setShowAddItem((v) => !v)}
            >
              {showAddItem ? "Close" : "Add"}
            </button>
          </div>
          {showAddItem && (
            <div className="grid grid-cols-2 gap-2">
              <input
                className="field-input col-span-2"
                placeholder="Item name"
                value={addDraft.name}
                onChange={(e) => setAddDraft({ ...addDraft, name: e.target.value })}
              />
              <input
                className="field-input"
                placeholder="Qty"
                value={addDraft.quantity}
                onChange={(e) => {
                  const qText = e.target.value;
                  const q = Number(qText);
                  const u = Number(addDraft.unit_price);
                  const c =
                    Number.isFinite(q) && Number.isFinite(u) && q > 0
                      ? String(Number((q * u).toFixed(2)))
                      : addDraft.cost;
                  setAddDraft({ ...addDraft, quantity: qText, cost: c });
                }}
              />
              <input
                className="field-input"
                placeholder="Unit price"
                value={addDraft.unit_price}
                onChange={(e) => {
                  const uText = e.target.value;
                  const q = Number(addDraft.quantity);
                  const u = Number(uText);
                  const c =
                    Number.isFinite(q) && Number.isFinite(u) && q > 0
                      ? String(Number((q * u).toFixed(2)))
                      : addDraft.cost;
                  setAddDraft({ ...addDraft, unit_price: uText, cost: c });
                }}
              />
              <input
                className="field-input"
                placeholder="Cost"
                value={addDraft.cost}
                onChange={(e) => setAddDraft({ ...addDraft, cost: e.target.value })}
              />
              <select
                className="field-input"
                value={addDraft.category}
                onChange={(e) => setAddDraft({ ...addDraft, category: e.target.value })}
              >
                <option value="veg">veg</option>
                <option value="non_veg">non_veg</option>
                <option value="drinks">drinks</option>
                <option value="other">other</option>
              </select>
              {addDraft.category === "other" && (
                <select
                  className="field-input col-span-2"
                  value={addDraft.other_subcategory}
                  onChange={(e) => setAddDraft({ ...addDraft, other_subcategory: e.target.value })}
                >
                  <option value="">choose other type</option>
                  <option value="starter">starter</option>
                  <option value="main_course">main_course</option>
                  <option value="bread">bread</option>
                  <option value="rice">rice</option>
                  <option value="dessert">dessert</option>
                  <option value="snack">snack</option>
                  <option value="side">side</option>
                </select>
              )}
              <button
                type="button"
                className="btn-primary col-span-2"
                onClick={addMissingItem}
                disabled={!addDraft.name.trim()}
              >
                Add Item
              </button>
            </div>
          )}
        </section>
      )}

      <section className="grid gap-2">
        {filteredItems.length === 0 && (
          <div className="glass rounded-2xl p-3 text-sm text-slate-300">
            No items in this view. Try another tab.
          </div>
        )}
        {filteredItems.map((item) => {
          const claim = claimsByItem[item.id] || { total: 0, mine: 0, others: [] };
          const available = Math.max(0, item.quantity - claim.total + claim.mine);
          const blockedByOthers = available <= 0 && claim.mine <= 0;
          return (
            <motion.div
              key={item.id}
              whileTap={{ scale: 0.97 }}
              className={`glass w-full rounded-2xl p-3 text-left transition ${
                blockedByOthers ? "opacity-45" : "hover:border-emerald-300"
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold">{item.name}</p>
                <span className={categoryClass(item.category)}>
                  {item.category || "other"}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-300">
                <span>
                  Qty {item.quantity} | Rs {item.cost}
                </span>
                <span className="text-amber-200">
                  You {claim.mine}/{item.quantity} · Lobby {claim.total}/{item.quantity}
                </span>
              </div>
              {claim.others.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {claim.others.map((entry) => (
                    <span
                      key={entry.id}
                      className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] text-slate-200"
                    >
                      {entry.name}: {entry.quantity}x
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-2">
                <MagneticButton
                  type="button"
                  disabled={!joined || blockedByOthers}
                  onClick={(e) => {
                    e.stopPropagation();
                    claimItem(item);
                  }}
                  className="btn-primary w-full rounded-full px-3 py-2 text-xs sm:w-auto sm:py-1"
                >
                  {blockedByOthers ? "Fully Claimed" : claim.mine > 0 ? "Update / Unclaim" : "Claim"}
                </MagneticButton>
              </div>
            </motion.div>
          );
        })}
      </section>

      {billImage && (
        <section className="glass mt-4 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-100">Captured Bill</p>
            <button
              className="btn-secondary rounded-full px-3 py-1 text-xs"
              onClick={() => setIsBillViewerOpen(true)}
            >
              View Fullscreen
            </button>
          </div>
          <div
            className="h-56 w-full cursor-zoom-in overflow-hidden rounded-xl border border-white/10 bg-slate-950/60 p-2"
            onDoubleClick={() => setIsBillViewerOpen(true)}
            title="Double tap to view fullscreen"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={billImage} alt="Receipt preview" className="h-full w-full object-contain" />
          </div>
        </section>
      )}

      {isBillViewerOpen && billImage && (
        <motion.div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-3"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setIsBillViewerOpen(false)}
        >
          <motion.div
            className="relative h-[95vh] w-[95vw] rounded-2xl border border-white/10 bg-slate-950/80 p-3"
            initial={{ scale: 0.96, opacity: 0.8 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0.8 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="text-xs text-slate-300">Captured Bill Viewer</div>
              <button
                className="btn-primary rounded-full px-3 py-1 text-xs"
                onClick={() => setIsBillViewerOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="flex h-[calc(95vh-56px)] items-center justify-center overflow-auto rounded-xl border border-white/10 bg-black/50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={billImage} alt="Bill Fullscreen" className="max-h-full max-w-full object-contain" />
            </div>
          </motion.div>
        </motion.div>
      )}

      {joined && (
        <div className="fixed inset-x-3 bottom-3 z-40 rounded-2xl border border-amber-300/25 bg-slate-950/90 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-lg backdrop-blur-xl md:static md:mt-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="text-slate-300">My Total</span>
            <span className="font-price text-lg font-semibold text-emerald-300">Rs {myTotal.toFixed(2)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="btn-primary w-full"
              onClick={() => setIsTotalModalOpen(true)}
            >
              Settle &amp; Pay
            </button>
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={async () => {
                await loadItems();
                await refreshSummary();
                await loadLobbyState();
                setStatus("Synced");
              }}
            >
              Sync
            </button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {claimConfirm && (
          <motion.div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setClaimConfirm(null)}
          >
            <motion.div
              className="w-full max-w-sm rounded-3xl border border-white/15 bg-[#0c0a09]/95 p-5 shadow-soft backdrop-blur-2xl"
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-base font-semibold text-white">Confirm Claim</h3>
              <p className="mt-2 text-sm text-slate-300">
                {`Confirm ${claimConfirm.label} for "${claimConfirm.item.name}"?`}
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  className="btn-ghost rounded-xl px-4 py-2"
                  onClick={() => setClaimConfirm(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="rounded-xl bg-[#f59e0b] px-4 py-2 text-sm font-semibold text-stone-950 transition hover:shadow-[0_0_15px_#f59e0b]"
                  onClick={confirmClaimAction}
                >
                  Confirm
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isTotalModalOpen && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsTotalModalOpen(false)}
          >
            <motion.div
              className="w-full max-w-md rounded-3xl border border-white/20 bg-stone-950/95 p-4 shadow-soft backdrop-blur-2xl"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">Your Breakdown</h3>
                <button
                  type="button"
                  className="btn-secondary rounded-full px-3 py-1 text-xs"
                  onClick={() => setIsTotalModalOpen(false)}
                >
                  Close
                </button>
              </div>
              <AnimatePresence mode="wait">
                {!isSettled ? (
                  <motion.div
                    key="breakdown-view"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="space-y-2 text-sm"
                  >
                    <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 p-2">
                      <span className="text-slate-300">Subtotal</span>
                      <span className="font-price text-emerald-200">Rs {myBaseTotal.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-amber-300/20 bg-amber-500/10 p-2">
                      <span className="text-amber-100">Extra Charges</span>
                      <span className="font-price text-amber-200">Rs {myExtraShare.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-amber-300/25 bg-amber-500/10 p-2 shadow-[inset_0_0_15px_rgba(245,158,11,0.2)]">
                      <span className="font-semibold text-amber-100">Payable</span>
                      <span className="font-price text-base font-bold text-amber-200">Rs {myTotal.toFixed(2)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={settleMyShare}
                      className="mt-4 w-full rounded-xl bg-[#f59e0b] py-3 font-bold text-black transition hover:shadow-[0_0_20px_rgba(245,158,11,0.4)]"
                    >
                      Settle My Share
                    </button>
                  </motion.div>
                ) : (
                  <motion.div
                    key="settled-view"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                    className="space-y-4 text-center"
                  >
                    <h4 className="text-2xl font-black text-emerald-300 drop-shadow-[0_0_14px_rgba(16,185,129,0.45)]">
                      Share Settled!
                    </h4>
                    <div className="mx-auto inline-flex items-center justify-center rounded-2xl bg-white p-4 shadow-[0_0_20px_rgba(245,158,11,0.3)]">
                      <QRCode value={upiString} size={200} style={{ width: 200, height: 200, display: "block" }} />
                    </div>
                    <p className="text-xs text-slate-300">
                      {HOST_UPI_ID
                        ? `Scan this UPI QR and pay host: Rs ${myTotal.toFixed(2)}`
                        : `Demo Settlement QR · Rs ${myTotal.toFixed(2)} (no live UPI linked)`}
                    </p>
                    {HOST_UPI_ID && (
                      <a
                        href={upiString}
                        className="block w-full rounded-xl bg-[#f59e0b] py-3 text-sm font-bold text-black transition hover:shadow-[0_0_20px_rgba(245,158,11,0.4)]"
                      >
                        Open UPI App (Rs {myTotal.toFixed(2)})
                      </a>
                    )}
                    <button
                      type="button"
                      className="w-full rounded-xl border border-white/20 bg-white/5 py-3 font-semibold text-white transition hover:bg-white/10"
                      onClick={() => setIsTotalModalOpen(false)}
                    >
                      Close
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}

export default function JoinPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-3xl p-4 md:p-6 text-sm text-slate-300">Loading lobby...</main>}>
      <JoinPageContent />
    </Suspense>
  );
}
