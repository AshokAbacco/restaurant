// src/tableReservation/components/ReservedTableConfirmModal.jsx
//
// Shown by the POS when staff pick a table that is reserved right now
// (see isWithinBookingTime). Two steps:
//
//   1. "Is this the same customer who booked this table or a different
//      customer?"
//        Same customer -> Confirm -> onSameCustomer(): the order goes ahead
//                         and the reservation is marked SEATED with it.
//        Different     -> step 2.
//   2. Warning that the table is already reserved -> "Use table anyway"
//      -> onDifferentCustomer(): the order goes ahead, the reservation is
//      left BOOKED for the real guests.
//
// Cancel / backdrop / Esc at any point -> onCancel(): table not used.

import { useEffect, useState } from "react";
import { FiAlertTriangle, FiCalendar, FiClock, FiUsers, FiPhone, FiX } from "react-icons/fi";
import {
  formatReservationDateTime,
  formatReservationTime,
  reservationEnd,
} from "../utils/reservationTiming";

export default function ReservedTableConfirmModal({
  open,
  table,
  reservation,
  onSameCustomer,
  onDifferentCustomer,
  onCancel,
}) {
  // Parents mount this only while a confirmation is pending, so every
  // popup starts fresh at the question.
  const [step, setStep] = useState("ASK"); // "ASK" | "WARN"

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && onCancel?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open || !reservation) return null;

  const until = formatReservationTime({ reservedFor: reservationEnd(reservation) });
  const isWarn = step === "WARN";

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onCancel} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reserved-table-title"
        className="relative w-full max-w-md rounded-2xl border border-[#E7EAE1] bg-white shadow-xl dark:border-[#262B24] dark:bg-[#1D231D]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E7EAE1] px-5 py-4 dark:border-[#262B24]">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                isWarn
                  ? "bg-red-50 text-[#EF5350] dark:bg-red-500/10 dark:text-red-400"
                  : "bg-[#F1ECFE] text-[#6D4AC4] dark:bg-[#7C5CD6]/15 dark:text-[#B7A2F2]"
              }`}
            >
              {isWarn ? <FiAlertTriangle size={18} /> : <FiCalendar size={18} />}
            </span>
            <div>
              <h3
                id="reserved-table-title"
                className="text-[15px] font-semibold text-[#1F2937] dark:text-white"
              >
                {isWarn
                  ? `${table?.name || "This table"} is already reserved`
                  : `${table?.name || "This table"} is reserved`}
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA8A0]">
                {formatReservationDateTime(reservation)}
                {until ? ` – ${until}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#F3F5EE] dark:text-[#9CA8A0] dark:hover:bg-white/10"
          >
            <FiX />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {/* Booking details — what staff compare against the guest in front of them */}
          <div className="rounded-xl border border-[#E7EAE1] bg-[#F7F8F4] px-3 py-2.5 text-sm dark:border-[#262B24] dark:bg-white/5">
            <p className="font-semibold text-[#1F2937] dark:text-white">
              {reservation.customerName}
            </p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#6B7280] dark:text-[#9CA8A0]">
              {reservation.customerPhone && (
                <span className="flex items-center gap-1">
                  <FiPhone size={12} /> {reservation.customerPhone}
                </span>
              )}
              <span className="flex items-center gap-1">
                <FiUsers size={12} /> {reservation.partySize} guest
                {reservation.partySize === 1 ? "" : "s"}
              </span>
              <span className="flex items-center gap-1">
                <FiClock size={12} /> {reservation.durationMinutes || 60} mins
              </span>
            </div>
          </div>

          {isWarn ? (
            <p className="text-sm text-[#4B5563] dark:text-[#C8D0C9]">
              This table is booked for{" "}
              <span className="font-semibold">{reservation.customerName}</span> at this
              time. Seating a different customer here may leave the booked guests
              without a table. The reservation will stay booked.
              <span className="mt-2 block font-medium text-[#1F2937] dark:text-white">
                Do you still want to use this table?
              </span>
            </p>
          ) : (
            <p className="text-sm font-medium text-[#1F2937] dark:text-white">
              Is this the same customer who booked this table or a different customer?
            </p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E7EAE1] px-5 py-3 dark:border-[#262B24]">
          {isWarn ? (
            <>
              <button
                type="button"
                onClick={() => setStep("ASK")}
                className="rounded-xl border border-[#E7EAE1] px-4 py-2 text-sm font-semibold text-[#6B7280] transition-colors hover:bg-[#F3F5EE] dark:border-[#262B24] dark:text-[#9CA8A0] dark:hover:bg-white/5"
              >
                Go back
              </button>
              <button
                type="button"
                onClick={onDifferentCustomer}
                className="rounded-xl bg-[#EF5350] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#E53935]"
              >
                Use table anyway
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep("WARN")}
                className="rounded-xl border border-[#E7EAE1] px-4 py-2 text-sm font-semibold text-[#6B7280] transition-colors hover:bg-[#F3F5EE] dark:border-[#262B24] dark:text-[#9CA8A0] dark:hover:bg-white/5"
              >
                Different customer
              </button>
              <button
                type="button"
                onClick={onSameCustomer}
                className="rounded-xl bg-[#3FA34D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#358F42] dark:bg-[#43B75A] dark:hover:bg-[#3AA34E]"
              >
                Same customer — Confirm
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}