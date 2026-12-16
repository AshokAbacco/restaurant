// src/pos/components/CounterPicker.jsx
//
// Phase 2.2 — the billing counter this POS device is using, shown in the
// order screen's header. A thin control, not a blocking modal — orders can
// still be placed without a counter (counterId is optional end-to-end).
//
// Driven by useBillingCounter (counterContext.js), which only ever loads the
// CURRENT branch's counters:
//   - no counters in this branch  -> amber "Select counter" with the
//                                    "add one in Settings" hint
//   - exactly one counter         -> selected automatically, shown as a
//                                    plain label (nothing to choose)
//   - several counters            -> dropdown; amber until one is picked
import { useEffect, useRef, useState } from "react";
import { MapPin, ChevronDown } from "lucide-react";

const NEUTRAL =
  "border-[#E7EAE1] dark:border-[#262B24] text-[#6B7280] dark:text-[#9CA8A0]";
const NEEDS_PICK =
  "border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-500/20";

export default function CounterPicker({ counters = [], counter, loading, select }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  // Close the menu on an outside click.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Still loading this branch's counters and nothing saved for it yet —
  // show nothing rather than flash a wrong or empty state.
  if (loading && !counter) return null;

  // Exactly one counter in this branch: it's the default, no dropdown.
  if (!loading && counters.length === 1 && counter) {
    return (
      <span
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${NEUTRAL}`}
        title="Billing counter for this branch"
      >
        <MapPin className="h-3.5 w-3.5" />
        {counter.name}
      </span>
    );
  }

  function handlePick(c) {
    select?.(c);
    setOpen(false);
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
          counter
            ? `${NEUTRAL} hover:bg-[#F3F5EE] dark:hover:bg-white/5`
            : NEEDS_PICK
        }`}
        title="Which billing counter is this?"
      >
        <MapPin className="h-3.5 w-3.5" />
        {counter ? counter.name : "Select counter"}
        <ChevronDown className="h-3 w-3" />
      </button>

      {open && (
        <div className="absolute right-0 z-20 mt-1 w-48 rounded-lg border border-[#E7EAE1] dark:border-[#262B24] bg-white dark:bg-[#1D231D] p-1 shadow-lg">
          {loading ? (
            <p className="px-2 py-1.5 text-xs text-[#9CA3AF] dark:text-[#6B7280]">Loading…</p>
          ) : counters.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-[#9CA3AF] dark:text-[#6B7280]">
              No counters set up yet — add one in Settings.
            </p>
          ) : (
            counters.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => handlePick(c)}
                className={`block w-full rounded-md px-2 py-1.5 text-left text-xs font-medium ${
                  counter?.id === c.id
                    ? "bg-[#EAF6EC] dark:bg-[#43B75A]/10 text-[#3FA34D] dark:text-[#43B75A]"
                    : "text-[#6B7280] dark:text-[#9CA8A0] hover:bg-[#F3F5EE] dark:hover:bg-white/5"
                }`}
              >
                {c.name}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}