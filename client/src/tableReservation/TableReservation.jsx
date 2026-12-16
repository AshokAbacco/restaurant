// src/tableReservation/pages/TableReservationsPage.jsx
//
// This is the missing "page" — it owns all the tableReservationApi.js calls
// (per the comment in ReservationModal.jsx: "parent page own all
// tableReservationApi.js calls") and renders ReservationModal (add/edit) +
// ReservationDetailsModal (view/actions) as children.
//
// Route: mount this at /table-reservations, e.g. in your router:
//   <Route path="/table-reservations" element={<TableReservationsPage />} />
import React, { useEffect, useMemo, useState, useCallback } from "react";
import {
  FiPlus,
  FiSearch,
  FiRefreshCw,
  FiCalendar,
  FiChevronDown,
  FiChevronLeft,
  FiChevronRight,
} from "react-icons/fi";
import {
  getReservations,
  createReservation,
  updateReservation,
  seatReservation,
  cancelReservation,
  noShowReservation,
  completeReservation,
} from "./api/tableReservationApi";
import { apiRequest } from "../api/apiClient";
import ReservationModal from "./components/ReservationModal";
import ReservationDetailsModal from "./components/ReservationDetailsModal";

const STATUS_STYLES = {
  BOOKED: "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400",
  SEATED: "bg-[#EAF6EC] text-[#3FA34D] dark:bg-[#43B75A]/10 dark:text-[#43B75A]",
  CANCELLED: "bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-[#9CA8A0]",
  NO_SHOW: "bg-red-50 text-[#EF5350] dark:bg-red-500/10 dark:text-red-400",
  COMPLETED: "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-400",
};

const STATUS_OPTIONS = ["BOOKED", "SEATED", "CANCELLED", "NO_SHOW", "COMPLETED"];

// Shown under "Active Reservations"; every other status (COMPLETED,
// CANCELLED, NO_SHOW) goes under "Reservation History".
const ACTIVE_STATUSES = ["BOOKED", "SEATED"];

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
        STATUS_STYLES[status] || STATUS_STYLES.BOOKED
      }`}
    >
      {status.replace("_", " ")}
    </span>
  );
}

export default function TableReservationsPage() {
  const [reservations, setReservations] = useState([]);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [filters, setFilters] = useState({ date: "", status: "", customer: "" });

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState(null); // reservation object when editing
  const [saving, setSaving] = useState(false);

  const [detailsReservation, setDetailsReservation] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  // ------------------------------------------------------------------
  // Data loading
  // ------------------------------------------------------------------

  // `silent` refreshes (the auto-refresh below) skip the loading state and
  // keep the current rows on a failed request, so the table doesn't flicker.
  const loadReservations = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await getReservations(filters);
      setReservations(Array.isArray(data) ? data : []);
    } catch (err) {
      if (!silent) setError(err.message || "Couldn't load reservations.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filters]);

  const loadTables = useCallback(async () => {
    // Adjust this path if your tables endpoint differs — this follows the
    // same /pos/<resource> convention as /pos/reservations.
    try {
      const { ok, data } = await apiRequest("/pos/tables");
      if (ok) {
        setTables(Array.isArray(data) ? data : data?.tables || []);
      }
    } catch {
      // Non-fatal — the add/edit modal's table picker will just be empty.
      setTables([]);
    }
  }, []);

  useEffect(() => {
    loadTables();
  }, [loadTables]);

  useEffect(() => {
    loadReservations();
  }, [loadReservations]);

  // Statuses change from other screens too — a reservation becomes SEATED
  // when the POS seats the booked customer, and COMPLETED once that table's
  // bill is closed (the server syncs this on every read). Re-read quietly
  // every 30s and whenever the tab comes back into focus so this page
  // stays in step with the Table View without pressing Refresh.
  useEffect(() => {
    const refresh = () => loadReservations({ silent: true });
    const timer = setInterval(refresh, 30000);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [loadReservations]);

  // ------------------------------------------------------------------
  // Add / Edit
  // ------------------------------------------------------------------

  function openAdd() {
    setEditing(null);
    setAddOpen(true);
  }

  function openEditFromDetails() {
    setEditing(detailsReservation);
    setDetailsReservation(null);
    setAddOpen(true);
  }

  function closeModal() {
    setAddOpen(false);
    setEditing(null);
  }

  async function handleSave(payload) {
    setSaving(true);
    try {
      if (editing) {
        await updateReservation(editing.id, payload);
      } else {
        await createReservation(payload);
      }
      closeModal();
      await loadReservations();
    } catch (err) {
      // Surface the error inside the modal instead of swallowing it.
      window.alert(err.message || "Couldn't save the reservation.");
    } finally {
      setSaving(false);
    }
  }

  // ------------------------------------------------------------------
  // Status transitions (from the details modal)
  // ------------------------------------------------------------------

  async function runAction(action, reservationId, successMessage) {
    setActionBusy(true);
    try {
      const updated = await action(reservationId);
      setDetailsReservation(updated);
      await loadReservations();
    } catch (err) {
      window.alert(err.message || "That action failed.");
    } finally {
      setActionBusy(false);
    }
  }

  // ------------------------------------------------------------------
  // Derived / filtered view
  // ------------------------------------------------------------------

  const filteredReservations = useMemo(() => {
    if (!filters.customer) return reservations;
    // Client-side fallback filter in case the backend `customer` filter
    // isn't applied yet — harmless no-op otherwise since it already matches.
    const q = filters.customer.toLowerCase();
    return reservations.filter((r) => r.customerName?.toLowerCase().includes(q));
  }, [reservations, filters.customer]);

  // Two sections: what still needs the floor's attention (BOOKED / SEATED)
  // on top, and everything that's finished below as history. The filters,
  // search and refresh above feed both sections exactly as before — this
  // only decides which section a row lands in and its order there.
  const { activeReservations, historyReservations } = useMemo(() => {
    const active = [];
    const history = [];
    for (const r of filteredReservations) {
      if (ACTIVE_STATUSES.includes(r.status)) active.push(r);
      else history.push(r);
    }
    const time = (r) => new Date(r.reservedFor).getTime();
    // Seated parties first (they're at a table now), then bookings soonest
    // first — the next guests to arrive are the next thing to prepare for.
    active.sort(
      (a, b) =>
        (a.status === "SEATED" ? 0 : 1) - (b.status === "SEATED" ? 0 : 1) ||
        time(a) - time(b),
    );
    // History newest first.
    history.sort((a, b) => time(b) - time(a));
    return { activeReservations: active, historyReservations: history };
  }, [filteredReservations]);

  // With a status filter picked, only the section that status belongs to is
  // shown, so the other doesn't sit there empty.
  const showActive = !filters.status || ACTIVE_STATUSES.includes(filters.status);
  const showHistory = !filters.status || !ACTIVE_STATUSES.includes(filters.status);

  // History is collapsed by default. When the status filter is set to a
  // history status (e.g. COMPLETED) it's the only section on screen, so it
  // is shown open instead of as a closed header.
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyExpanded = historyOpen || !showActive;

  // Changing any filter or the search sends both sections back to page 1
  // (the key remounts them). The 30s auto-refresh keeps the current page.
  const sectionKey = JSON.stringify(filters);

  return (
    <div className="p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-bold text-[#1F2937] dark:text-white">
            Table Reservations
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#9CA8A0]">
            {loading ? "Loading…" : `${filteredReservations.length} reservation${filteredReservations.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <button
          onClick={openAdd}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-white bg-[#3FA34D] hover:bg-[#358F42] dark:bg-[#43B75A] dark:hover:bg-[#3AA34E] transition-colors"
        >
          <FiPlus /> Add Reservation
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative">
          <FiCalendar className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] dark:text-[#6B7280]" />
          <input
            type="date"
            value={filters.date}
            onChange={(e) => setFilters((f) => ({ ...f, date: e.target.value }))}
            className="pl-9 pr-3 py-2 rounded-xl border border-[#E7EAE1] dark:border-[#262B24] bg-white dark:bg-[#1D231D] text-sm text-[#1F2937] dark:text-white outline-none focus:border-[#3FA34D]"
          />
        </div>

        <select
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          className="px-3 py-2 rounded-xl border border-[#E7EAE1] dark:border-[#262B24] bg-white dark:bg-[#1D231D] text-sm text-[#1F2937] dark:text-white outline-none focus:border-[#3FA34D]"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s.replace("_", " ")}
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] dark:text-[#6B7280]" />
          <input
            type="text"
            placeholder="Search customer…"
            value={filters.customer}
            onChange={(e) => setFilters((f) => ({ ...f, customer: e.target.value }))}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E7EAE1] dark:border-[#262B24] bg-white dark:bg-[#1D231D] text-sm text-[#1F2937] dark:text-white outline-none focus:border-[#3FA34D]"
          />
        </div>

        <button
          onClick={loadReservations}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#E7EAE1] dark:border-[#262B24] text-sm text-[#6B7280] dark:text-[#9CA8A0] hover:bg-[#F3F5EE] dark:hover:bg-white/5 disabled:opacity-50"
        >
          <FiRefreshCw className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600">{error}</div>
      )}

      {/* Active reservations — BOOKED / SEATED */}
      {showActive && (
        <ReservationSection
          key={`active-${sectionKey}`}
          title="Active Reservations"
          subtitle="Booked and seated"
          reservations={activeReservations}
          loading={loading}
          emptyText="No active reservations."
          onSelect={setDetailsReservation}
        />
      )}

      {/* Reservation history — COMPLETED / CANCELLED (and NO SHOW) */}
      {showHistory && (
        <ReservationSection
          key={`history-${sectionKey}`}
          title="Reservation History"
          subtitle="Completed and cancelled"
          reservations={historyReservations}
          loading={loading}
          emptyText="No past reservations."
          onSelect={setDetailsReservation}
          className={showActive ? "mt-8" : ""}
          collapsible={showActive}
          expanded={historyExpanded}
          onToggle={() => setHistoryOpen((v) => !v)}
        />
      )}

      {/* Add / Edit modal */}
      <ReservationModal
        open={addOpen}
        reservation={editing}
        tables={tables}
        onClose={closeModal}
        onSave={handleSave}
        saving={saving}
      />

      {/* Details modal */}
      <ReservationDetailsModal
        open={Boolean(detailsReservation)}
        reservation={detailsReservation}
        onClose={() => setDetailsReservation(null)}
        onEdit={openEditFromDetails}
        onSeat={() => runAction((id) => seatReservation(id), detailsReservation.id)}
        onCancel={() => runAction((id) => cancelReservation(id), detailsReservation.id)}
        onNoShow={() => runAction((id) => noShowReservation(id), detailsReservation.id)}
        onComplete={() => runAction((id) => completeReservation(id), detailsReservation.id)}
        busy={actionBusy}
      />
    </div>
  );
}

const PAGE_SIZE = 12;

// ----------------------------------------------------------------------
// One titled reservations table — same columns, rows and click-to-open
// details as the original single list, used for both sections. Paged at
// PAGE_SIZE rows; optionally collapsible (Reservation History).
// ----------------------------------------------------------------------
function ReservationSection({
  title,
  subtitle,
  reservations,
  loading,
  emptyText,
  onSelect,
  className = "",
  collapsible = false,
  expanded = true,
  onToggle,
}) {
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(reservations.length / PAGE_SIZE));
  // If a refresh shrinks the list (e.g. rows moved to history), stay on the
  // last page that still exists rather than showing an empty one.
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const pageRows = reservations.slice(startIndex, startIndex + PAGE_SIZE);

  return (
    <section className={className}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-base font-semibold text-[#1F2937] dark:text-white">{title}</h2>
          <span className="rounded-full bg-[#F3F5EE] px-2 py-0.5 text-xs font-semibold text-[#6B7280] dark:bg-white/5 dark:text-[#9CA8A0]">
            {reservations.length}
          </span>
          <span className="text-xs text-[#9CA3AF] dark:text-[#6B7280]">{subtitle}</span>
        </div>

        {collapsible && (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="flex items-center gap-1.5 rounded-xl border border-[#E7EAE1] px-3 py-1.5 text-sm text-[#6B7280] hover:bg-[#F3F5EE] dark:border-[#262B24] dark:text-[#9CA8A0] dark:hover:bg-white/5"
          >
            {expanded ? "Hide" : "Show"}
            <FiChevronDown
              className={`transition-transform ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        )}
      </div>

      {expanded && (
      <div className="rounded-2xl border border-[#E7EAE1] dark:border-[#262B24] overflow-hidden bg-white dark:bg-[#171C17]">
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="bg-[#F3F5EE] dark:bg-white/5 text-left text-[#6B7280] dark:text-[#9CA8A0]">
              <th className="w-[18%] px-4 py-3 font-semibold">Customer</th>
              <th className="w-[16%] px-4 py-3 font-semibold">Phone</th>
              <th className="w-[18%] px-4 py-3 font-semibold">Table</th>
              <th className="w-[9%] px-4 py-3 font-semibold">Party</th>
              <th className="w-[22%] px-4 py-3 font-semibold">Date &amp; Time</th>
              <th className="w-[17%] px-4 py-3 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E7EAE1] dark:divide-[#262B24]">
            {!loading && reservations.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#9CA3AF] dark:text-[#6B7280]">
                  {emptyText}
                </td>
              </tr>
            )}

            {pageRows.map((r) => {
              const dt = new Date(r.reservedFor);
              return (
                <tr
                  key={r.id}
                  onClick={() => onSelect(r)}
                  className="cursor-pointer hover:bg-[#F3F5EE] dark:hover:bg-white/5 transition-colors"
                >
                  <td className="truncate px-4 py-3 font-medium text-[#1F2937] dark:text-white">
                    {r.customerName}
                  </td>
                  <td className="px-4 py-3 text-[#6B7280] dark:text-[#9CA8A0]">
                    {r.customerPhone || "—"}
                  </td>
                  <td className="px-4 py-3 text-[#6B7280] dark:text-[#9CA8A0]">
                    {r.table?.name || "—"}
                    {r.table?.floor?.name ? ` — ${r.table.floor.name}` : ""}
                  </td>
                  <td className="px-4 py-3 text-[#6B7280] dark:text-[#9CA8A0]">{r.partySize}</td>
                  <td className="px-4 py-3 text-[#6B7280] dark:text-[#9CA8A0]">
                    {dt.toLocaleDateString()}{" "}
                    {dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {reservations.length > PAGE_SIZE && (
          <Pagination
            page={currentPage}
            totalPages={totalPages}
            from={startIndex + 1}
            to={startIndex + pageRows.length}
            total={reservations.length}
            onChange={setPage}
          />
        )}
      </div>
      )}
    </section>
  );
}

// Compact pager: "Showing 13–24 of 40" + Prev / page numbers / Next.
// Long ranges collapse to 1 … 4 5 6 … 10 so it never wraps.
function Pagination({ page, totalPages, from, to, total, onChange }) {
  const pages = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages[pages.length - 1] !== "…") pages.push("…");
  }

  const btn =
    "flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7EAE1] px-4 py-3 dark:border-[#262B24]">
      <span className="text-xs text-[#6B7280] dark:text-[#9CA8A0]">
        Showing {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page === 1}
          aria-label="Previous page"
          className={`${btn} text-[#6B7280] hover:bg-[#F3F5EE] dark:text-[#9CA8A0] dark:hover:bg-white/5`}
        >
          <FiChevronLeft />
        </button>
        {pages.map((p, i) =>
          p === "…" ? (
            <span key={`gap-${i}`} className="px-1 text-sm text-[#9CA3AF]">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onChange(p)}
              aria-current={p === page ? "page" : undefined}
              className={`${btn} ${
                p === page
                  ? "bg-[#3FA34D] font-semibold text-white dark:bg-[#43B75A]"
                  : "text-[#6B7280] hover:bg-[#F3F5EE] dark:text-[#9CA8A0] dark:hover:bg-white/5"
              }`}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page === totalPages}
          aria-label="Next page"
          className={`${btn} text-[#6B7280] hover:bg-[#F3F5EE] dark:text-[#9CA8A0] dark:hover:bg-white/5`}
        >
          <FiChevronRight />
        </button>
      </div>
    </div>
  );
}