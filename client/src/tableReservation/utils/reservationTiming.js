// src/tableReservation/utils/reservationTiming.js
//
// Shared rules for "is this table reserved today?" and "is staff trying to
// use it during the booking?" — used by the Table View cards, the POS table
// strip, and the POS reserved-table confirmation, so all three agree.
//
// `reservation` is the `upcomingReservation` object the tables board
// returns for each table: { id, customerName, customerPhone, partySize,
// reservedFor, durationMinutes, status: "BOOKED" | "SEATED", seatedAt }.

// How early before the booking time the table counts as "in use for the
// booking". A walk-in seated 20 minutes before a 7:30 PM booking will
// still be eating at 7:30, so staff should be asked about it.
export const BOOKING_LEAD_MINUTES = 30;

const DEFAULT_DURATION_MINUTES = 60;

export function reservationStart(reservation) {
  return reservation ? new Date(reservation.reservedFor) : null;
}

export function reservationEnd(reservation) {
  if (!reservation) return null;
  const start = reservationStart(reservation).getTime();
  const minutes = Number(reservation.durationMinutes) || DEFAULT_DURATION_MINUTES;
  return new Date(start + minutes * 60000);
}

function isSameLocalDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Booked (or seated) for today's date — gets the highlight on the floor. */
export function isReservedToday(reservation, now = new Date()) {
  if (!reservation) return false;
  if (reservation.status === "SEATED") return true;
  return isSameLocalDay(reservationStart(reservation), now);
}

/**
 * A still-BOOKED reservation whose booking time is now: from
 * BOOKING_LEAD_MINUTES before it starts until it ends. Using the table in
 * this window triggers the "same customer or different customer?" prompt.
 */
export function isWithinBookingTime(reservation, now = new Date()) {
  if (!reservation || reservation.status !== "BOOKED") return false;
  const from = reservationStart(reservation).getTime() - BOOKING_LEAD_MINUTES * 60000;
  const to = reservationEnd(reservation).getTime();
  const t = now.getTime();
  return t >= from && t <= to;
}

export function formatReservationTime(reservation) {
  if (!reservation) return "";
  return reservationStart(reservation).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "16 Dec, 7:30 pm" — short enough for a ~90px table card. */
export function formatReservationDateTime(reservation) {
  if (!reservation) return "";
  const start = reservationStart(reservation);
  const date = start.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return `${date}, ${formatReservationTime(reservation)}`;
}