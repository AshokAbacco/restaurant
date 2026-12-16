// src/pos/api/counterContext.js
//
// Phase 2.2 — Counter/Terminal selection. A "counter" (BillingCounter) is
// a property of the PHYSICAL POS device, not of whoever is logged in —
// the same terminal keeps its counter identity across shifts/logins, and
// one staff login can be used at different counters at different times.
// That's why this lives in localStorage (per-browser/device), not in
// AuthContext or the JWT.
//
// FIX (multi-branch): the selection is now remembered PER BRANCH (outlet).
// It used to be one browser-wide value, so after switching from Second
// Branch to Third Branch the POS still showed — and sent on every order —
// Second Branch's counter, which the server then rejected ("Counter not
// found") because counters belong to one outlet. Now each branch keeps its
// own choice, and every choice is checked against that branch's live
// counter list before it's used (see useBillingCounter below).

import { useEffect, useState } from "react";
import { getCounters } from "./posApi";

const STORAGE_PREFIX = "pos:selectedCounter";
// The old browser-wide key. Read once per branch for migration (only if the
// counter it names actually belongs to that branch), then removed.
const LEGACY_KEY = STORAGE_PREFIX;

const keyFor = (outletId) => `${STORAGE_PREFIX}:${outletId}`;

function readKey(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getSelectedCounter(outletId) {
  if (!outletId) return null;
  return readKey(keyFor(outletId));
}

export function getSelectedCounterId(outletId) {
  return getSelectedCounter(outletId)?.id || null;
}

export function setSelectedCounter(outletId, counter) {
  if (!outletId || !counter) return;
  try {
    localStorage.setItem(
      keyFor(outletId),
      JSON.stringify({ id: counter.id, name: counter.name }),
    );
  } catch {
    // Storage full / private mode — the in-memory selection still works
    // for this session.
  }
}

export function clearSelectedCounter(outletId) {
  try {
    if (outletId) localStorage.removeItem(keyFor(outletId));
    else localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Decide which counter this device uses in this branch, given the branch's
 * active counters:
 *   - none set up          -> null
 *   - exactly one          -> that one, automatically (no picking needed)
 *   - several              -> the one saved for this branch, if it still
 *                             exists and is active; otherwise null so staff
 *                             pick one
 */
export function resolveCounter(counters, outletId) {
  if (!Array.isArray(counters) || counters.length === 0) return null;
  if (counters.length === 1) return counters[0];

  const saved = getSelectedCounter(outletId);
  const match = saved && counters.find((c) => c.id === saved.id);
  if (match) return match;

  // One-time migration from the old browser-wide key — only accepted when
  // that counter really is one of THIS branch's counters.
  const legacy = readKey(LEGACY_KEY);
  const legacyMatch = legacy && counters.find((c) => c.id === legacy.id);
  return legacyMatch || null;
}

/**
 * The POS screen's billing counter for the current branch.
 * Returns { counters, counter, loading, select }.
 *   counters — this branch's active counters
 *   counter  — the one in use (null if none set up / not picked yet)
 *   select   — pick a counter (multi-counter branches)
 */
export function useBillingCounter(outletId) {
  const [counters, setCounters] = useState([]);
  // Until the list loads, use this branch's saved choice (never another
  // branch's), so an order placed in the first second still carries it.
  const [counter, setCounter] = useState(() => getSelectedCounter(outletId));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!outletId) return undefined;
    let cancelled = false;

    getCounters({ activeOnly: true })
      .then((list) => {
        if (cancelled) return;
        const active = Array.isArray(list) ? list : [];
        const resolved = resolveCounter(active, outletId);
        setCounters(active);
        setCounter(resolved);
        if (resolved) setSelectedCounter(outletId, resolved);
        else clearSelectedCounter(outletId);
        // The old browser-wide value has done its job either way.
        clearSelectedCounter();
      })
      // Offline / request failed: keep this branch's saved choice.
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [outletId]);

  function select(next) {
    setSelectedCounter(outletId, next);
    setCounter(next);
  }

  return { counters, counter, loading, select };
}