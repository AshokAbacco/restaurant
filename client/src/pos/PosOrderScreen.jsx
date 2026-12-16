// src/pos/PosOrderScreen.jsx
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import TableStrip from "./components/TableStrip";
import ReservedTableConfirmModal from "../tableReservation/components/ReservedTableConfirmModal";
import { isWithinBookingTime } from "../tableReservation/utils/reservationTiming";
import MenuBrowser from "./components/MenuBrowser";
import OrderTicket from "./components/OrderTicket";
import KotPrintModal from "./components/KotPrintModal";
import SuccessToast from "./components/SuccessToast";
import CounterPicker from "./components/CounterPicker";
import {
  createOrder,
  placeOrderAndSendToKitchen,
  getOnlinePlatforms,
  createOnlinePlatform,
  updateOnlinePlatform,
  deleteOnlinePlatform,
  getKitchenBranches,
  getTablesBoard,
  getOrder,
  addItemsToOrder,
  sendToKitchen,
} from "./api/posApi";
import { placeDineInOrder } from "../offline/offlineQueue";
import { useBillingCounter } from "./api/counterContext";
import { useAuth } from "../auth/AuthContext";
import { fetchWithOfflineFallback } from "../offline/offlineCache";
import { useCrm } from "../CRM/CrmContext";
import { lookupCustomerByMobile, linkOrderCustomer } from "../CRM/crmApi";

export default function PosOrderScreen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Deep links from the Table View. `tableId` opens straight onto a table
  // (its View button, and tapping a blank card); `orderType` opens the
  // Delivery / Pick Up tabs. Read once on mount rather than tracked — this
  // is an entry point, not a controlled prop, and re-reading it would fight
  // the person the moment they picked a different table by hand.
  // "DELIVERY" is mapped to "ONLINE" because that's this screen's internal
  // name for the delivery tab — the server stores these as DELIVERY orders
  // tagged with a platform, but the tab, the platform picker and the
  // placement branch all key off "ONLINE". Without the mapping, a
  // ?orderType=DELIVERY link set a value no tab matched, and placeOrder
  // fell through to the dine-in path and asked for a table.
  const initialOrderType = searchParams.get("orderType");
  const [orderType, setOrderType] = useState(() => {
    if (initialOrderType === "DELIVERY" || initialOrderType === "ONLINE")
      return "ONLINE";
    if (initialOrderType === "TAKEAWAY") return "TAKEAWAY";
    return "DINE_IN";
  });

  // Online Orders (Swiggy, Zomato, etc.) — the platform list is fetched
  // once on mount (not just when the ONLINE tab is active) so switching
  // to that tab doesn't show an empty dropdown for a beat while it loads.
  const [onlinePlatforms, setOnlinePlatforms] = useState([]);
  // ?platformId= comes from the Table View's per-platform "New Swiggy" /
  // "New Zomato" tiles, so the picker is already filled in on arrival.
  const [selectedPlatformId, setSelectedPlatformId] = useState(
    () => searchParams.get("platformId") || "",
  );

  // Kitchen Branches — the physical kitchens this outlet has configured.
  // Order whose kitchen ticket should be printed. Dine-in and online set
  // this the instant the order reaches the kitchen; takeaway doesn't, since
  // its ticket is printed from Billing after payment.
  const [printKotOrderId, setPrintKotOrderId] = useState(null);
  // Ids of the KOTs created by THIS send. When set, the print modal shows
  // only these, so a second round on an occupied table prints just the new
  // items instead of the whole order again. Null = show every KOT on the
  // order (a brand-new order only has its own, so that is already correct).
  const [printKotIds, setPrintKotIds] = useState(null);

  const [kitchenBranches, setKitchenBranches] = useState([]);
  const [selectedKitchenBranchId, setSelectedKitchenBranchId] = useState("");

  useEffect(() => {
    getKitchenBranches()
      .then((branches) => {
        const list = Array.isArray(branches) ? branches : [];
        setKitchenBranches(list);
        // With exactly one kitchen there's no decision to make, so preselect
        // it. That's what keeps this feature invisible to single-kitchen
        // restaurants — OrderTicket only *requires* a choice when
        // kitchenBranches.length > 1.
        if (list.length === 1) setSelectedKitchenBranchId(list[0].id);
      })
      .catch(() => setKitchenBranches([]));
  }, []);
  const [addingPlatform, setAddingPlatform] = useState(false);

  useEffect(() => {
    getOnlinePlatforms({ activeOnly: true })
      .then(setOnlinePlatforms)
      .catch(() => setOnlinePlatforms([]));
  }, []);

  async function handleAddPlatform(name) {
    setAddingPlatform(true);
    try {
      const platform = await createOnlinePlatform({ name });
      setOnlinePlatforms((prev) => [...prev, platform].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedPlatformId(platform.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setAddingPlatform(false);
    }
  }

  // Edit / delete a delivery platform from the ticket's dropdown. Both update
  // the local list straight away so the dropdown reflects the change without
  // a reload. They re-throw so the ticket can keep its edit form / dialog
  // open on failure.
  const [savingPlatform, setSavingPlatform] = useState(false);

  async function handleEditPlatform(id, name) {
    setSavingPlatform(true);
    try {
      const updated = await updateOnlinePlatform(id, { name });
      setOnlinePlatforms((prev) =>
        prev
          .map((p) => (p.id === id ? { ...p, ...updated } : p))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setSavingPlatform(false);
    }
  }

  async function handleDeletePlatform(id) {
    setSavingPlatform(true);
    try {
      await deleteOnlinePlatform(id);
      setOnlinePlatforms((prev) => prev.filter((p) => p.id !== id));
      setSelectedPlatformId((cur) => (cur === id ? "" : cur));
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setSavingPlatform(false);
    }
  }
  // TableStrip's onSelect now hands back the FULL table object (id, status,
  // and its active order if occupied) — not just an id string. Keep the
  // whole object here since we'll need table.order shortly to support
  // "add items to an existing order"; derive a plain id below for anything
  // that only needs the id (the API payload, and the selectedTableId prop
  // TableStrip uses to highlight the active selection).
  // Billing counter for the CURRENT branch only — auto-picked when the
  // branch has one counter, chosen from a dropdown when it has several.
  // Its id goes on every order placed from this screen (see counterId below).
  const { user } = useAuth();
  const billingCounter = useBillingCounter(user?.outlet?.id || null);

  const [selectedTable, setSelectedTable] = useState(null);
  const tableId = selectedTable?.id ?? null;

  // ==========================================
  // RESERVED TABLES
  // ==========================================
  //
  // Picking a free table that is booked right now (see isWithinBookingTime)
  // asks first: same customer who booked it, or a different one? Same
  // customer -> the order carries `reservationId`, and the server marks the
  // reservation SEATED with the order (then COMPLETED once the table is
  // released). Different customer -> a warning, then the order goes ahead
  // and the reservation stays BOOKED for the real guests.
  const [pendingReservedTable, setPendingReservedTable] = useState(null);
  const [linkedReservationId, setLinkedReservationId] = useState(null);

  function handleSelectTable(table) {
    const reservation = table?.upcomingReservation;
    if (
      table &&
      table.id !== tableId &&
      !table.order && // already in use -> adding items, not seating anyone
      isWithinBookingTime(reservation)
    ) {
      setPendingReservedTable(table);
      return;
    }
    setLinkedReservationId(null);
    setSelectedTable(table);
  }

  function confirmReservedTable(sameCustomer) {
    const table = pendingReservedTable;
    setPendingReservedTable(null);
    if (!table) return;
    setLinkedReservationId(sameCustomer ? table.upcomingReservation?.id || null : null);
    setSelectedTable(table);
  }

  // Which floor tab TableStrip should open on, so a deep-linked table is
  // visible in the strip rather than selected-but-offscreen under another
  // floor. Null until the board resolves the table.
  const [deepLinkFloorId, setDeepLinkFloorId] = useState(null);

  // Resolve ?tableId= into the full table object TableStrip's onSelect would
  // otherwise have handed over. The board is the same call TableStrip makes,
  // so this costs one extra request on a deep link and nothing at all
  // otherwise.
  useEffect(() => {
    const deepLinkTableId = searchParams.get("tableId");
    if (!deepLinkTableId) return;

    let cancelled = false;

    // Reads the board TableStrip is already fetching for this floor rather
    // than issuing a second full-board request. It's the same cache key, so
    // on a warm cache this costs nothing; previously this was a duplicate
    // fetch of every table in the building to identify one of them, racing
    // TableStrip's own fetch on page load.
    fetchWithOfflineFallback("pos:tables-board", getTablesBoard)
      .then(({ data }) => {
        if (cancelled) return;
        const table = (data || []).find((t) => t.id === deepLinkTableId);
        if (!table) return;
        // Same check as tapping it in the strip — a reserved table opened
        // from the Table View asks the same/different-customer question.
        handleSelectTable(table);
        setDeepLinkFloorId(table.floorId || null);
      })
      // A stale link (table since deleted) or a failed board just means the
      // screen opens with nothing selected, which is the normal POS state.
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // Mount-only: see the note on initialOrderType above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ==========================================
  // THE ORDER ALREADY OPEN ON THIS TABLE
  // ==========================================
  //
  // Selecting an occupied table used to start a blank ticket, so a second
  // round became a second order on the same table and the guests got two
  // bills. Now the open order is fetched and shown, and anything added
  // joins it.
  //
  // The board's `table.order` is a summary (id, totals, kitchen status) with
  // no line items, so it tells us WHICH order to load but not what's on it —
  // hence the getOrder call rather than reading the board object directly.

  const [existingOrder, setExistingOrder] = useState(null);
  const [loadingExistingOrder, setLoadingExistingOrder] = useState(false);

  // Bumped by placeOrder to re-pull the order after items are added, so the
  // "Already ordered" list includes the round that was just sent without a
  // manual refresh.
  const [orderReloadKey, setOrderReloadKey] = useState(0);

  // Set by ?orderId= — the Table View's Takeaway and Delivery cards link
  // straight to an order rather than to a table.
  const deepLinkOrderId = searchParams.get("orderId");

  const existingOrderId = deepLinkOrderId || selectedTable?.order?.id || null;

  useEffect(() => {
    if (!existingOrderId) {
      setExistingOrder(null);
      return;
    }

    let cancelled = false;
    setLoadingExistingOrder(true);

    getOrder(existingOrderId)
      .then((order) => {
        if (cancelled) return;
        setExistingOrder(order);

        // A deep-linked takeaway or delivery order has to bring its own
        // context with it — nothing else on this screen knows the order
        // type, and the tab would otherwise sit on Dine In.
        if (deepLinkOrderId && order) {
          if (order.orderType === "TAKEAWAY") setOrderType("TAKEAWAY");
          else if (order.orderType === "DELIVERY") {
            setOrderType("ONLINE");
            if (order.onlinePlatformId)
              setSelectedPlatformId(order.onlinePlatformId);
          }
          if (order.kitchenBranchId)
            setSelectedKitchenBranchId(order.kitchenBranchId);
        }
      })
      // A closed or deleted order just means a blank ticket, which is the
      // normal state of this screen.
      .catch(() => {
        if (!cancelled) setExistingOrder(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingExistingOrder(false);
      });

    return () => {
      cancelled = true;
    };
  }, [existingOrderId, deepLinkOrderId, orderReloadKey]);

  // ==========================================
  // CRM — CUSTOMER ON THIS ORDER
  // ==========================================
  //
  // Everything here is inert unless Settings -> CRM is on: no panel is
  // rendered, and no customerId is ever added to an order payload.
  const { enabled: crmEnabled, config: crmConfig } = useCrm();
  const [customer, setCustomer] = useState(null);
  const [linkingCustomer, setLinkingCustomer] = useState(false);

  // When an already-placed order is opened, show the customer it's linked
  // to (with fresh stats), or an empty picker if it has none. Switching to
  // a new blank ticket clears it.
  const existingOrderKey = existingOrder?.id || null;
  const existingOrderMobile = existingOrder?.customer?.mobile || null;
  useEffect(() => {
    if (!crmEnabled) {
      setCustomer(null);
      return undefined;
    }
    if (!existingOrderKey) {
      setCustomer(null);
      return undefined;
    }
    if (!existingOrderMobile) {
      setCustomer(null);
      return undefined;
    }
    let cancelled = false;
    lookupCustomerByMobile(existingOrderMobile)
      .then(({ customer: c }) => !cancelled && setCustomer(c || existingOrder.customer))
      .catch(() => !cancelled && setCustomer(existingOrder.customer));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crmEnabled, existingOrderKey, existingOrderMobile]);

  async function handleCustomerChange(next) {
    // New ticket: just remember the choice; it goes on the order at placement.
    if (!existingOrder) {
      setCustomer(next);
      return;
    }
    // Order already placed: link (or unlink) it now, so the customer's
    // history includes this visit even if nothing else is added.
    setLinkingCustomer(true);
    setError(null);
    try {
      await linkOrderCustomer(existingOrder.id, next?.id ?? null);
      setCustomer(next);
      setExistingOrder((o) => (o ? { ...o, customerId: next?.id ?? null, customer: next } : o));
    } catch (err) {
      setError(err.message);
    } finally {
      setLinkingCustomer(false);
    }
  }

  const customerRequired =
    crmEnabled &&
    !existingOrder &&
    ((orderType === "TAKEAWAY" && !!crmConfig?.requireCustomerForTakeaway) ||
      (orderType === "ONLINE" && !!crmConfig?.requireCustomerForDelivery));

  // Only ever sent when CRM is on.
  const crmCustomerFields = () =>
    crmEnabled && customer?.id ? { customerId: customer.id } : {};

  const [cart, setCart] = useState([]);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState(null);
  const [lastOrder, setLastOrder] = useState(null);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  // A ref (not state) because state updates are async and a fast double-click
  // can fire both handlers before a re-render disables the button. The ref
  // updates immediately, so the second click bails out synchronously.
  const submittingRef = useRef(false);

  // RESPONSIVE: below lg (phones + tablets in portrait) the order ticket
  // sits UNDER the menu, so after tapping a few dishes the cart is off
  // screen. A floating "View order" bar shows the running count/total and
  // jumps to the ticket; it hides itself once the ticket is in view.
  const ticketRef = useRef(null);
  const [ticketInView, setTicketInView] = useState(false);

  useEffect(() => {
    const el = ticketRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setTicketInView(entry.isIntersecting),
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // OrderTicket identifies every cart row by `cartLineId` (not menuItemId —
  // two lines can share a menuItemId once add-ons make them distinct). Use
  // crypto.randomUUID when it's available and fall back to a manual id.
  function makeCartLineId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID)
      return crypto.randomUUID();
    return `line_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function addItem(menuItem) {
    setCart((prev) => {
      // Only merge into an existing plain line (no add-ons yet) — once a
      // line has add-ons it's no longer interchangeable with a fresh tap.
      const existing = prev.find(
        (i) => i.menuItemId === menuItem.id && (i.addOns || []).length === 0,
      );
      if (existing) {
        return prev.map((i) =>
          i.cartLineId === existing.cartLineId
            ? { ...i, quantity: i.quantity + 1 }
            : i,
        );
      }
      return [
        ...prev,
        {
          cartLineId: makeCartLineId(),
          menuItemId: menuItem.id,
          name: menuItem.name,
          sellingPrice: Number(menuItem.sellingPrice),
          gstPercent: Number(menuItem.gstPercent || 0),
          // Kept only for the offline Kitchen Display preview ticket (see
          // getQueuedKots() in offline/offlineQueue.js) — never sent to
          // the server, which derives the section itself from the
          // MenuItem record. menuItem.kitchenSection comes from the
          // backend's `include: { kitchenSection: true }` on GET /menu.
          kitchenSectionId:
            menuItem.kitchenSectionId || menuItem.kitchenSection?.id || null,
          kitchenSectionName: menuItem.kitchenSection?.name || null,
          quantity: 1,
          notes: "",
          addOns: [],
        },
      ];
    });
  }

  function increment(cartLineId) {
    setCart((prev) =>
      prev.map((i) =>
        i.cartLineId === cartLineId ? { ...i, quantity: i.quantity + 1 } : i,
      ),
    );
  }

  function decrement(cartLineId) {
    setCart((prev) =>
      prev
        .map((i) =>
          i.cartLineId === cartLineId ? { ...i, quantity: i.quantity - 1 } : i,
        )
        .filter((i) => i.quantity > 0),
    );
  }

  function remove(cartLineId) {
    setCart((prev) => prev.filter((i) => i.cartLineId !== cartLineId));
  }

  function setNote(cartLineId, notes) {
    setCart((prev) =>
      prev.map((i) => (i.cartLineId === cartLineId ? { ...i, notes } : i)),
    );
  }

  function editAddOns(cartLineId, addOns) {
    setCart((prev) =>
      prev.map((i) => (i.cartLineId === cartLineId ? { ...i, addOns } : i)),
    );
  }

  async function placeOrder() {
    if (submittingRef.current) return; // already in flight — ignore the extra click
    submittingRef.current = true;
    setError(null);
    if (customerRequired && !customer) {
      setError("Select or add a customer for this order.");
      submittingRef.current = false;
      return;
    }
    setPlacing(true);

    const items = cart.map((i) => ({
      menuItemId: i.menuItemId,
      quantity: i.quantity,
      notes: i.notes || undefined,
      ...(i.addOns && i.addOns.length
        ? {
            addOns: i.addOns.map((a) => ({
              addOnId: a.addOnId,
              quantity: a.quantity,
            })),
          }
        : {}),
    }));

    try {
      // ==========================================
      // ADDING TO AN ORDER THAT'S ALREADY OPEN
      // ==========================================
      //
      // Checked before any of the order-type branches below, because it
      // applies to all of them — a second round on a table, an item added
      // to a takeaway before it's paid, a substitution on a delivery order.
      // None of those should mint a new order.
      //
      // Two calls rather than one: addItemsToOrder returns the new
      // OrderItem ids, and sendToKitchen needs exactly those ids so the
      // KOT covers the new round only and not everything on the table
      // again.
      if (existingOrder) {
        const { newItems } = await addItemsToOrder(existingOrder.id, items);
        const newItemIds = (newItems || []).map((i) => i.id);

        // An unpaid takeaway follows the same rule as a new one: the
        // kitchen doesn't start on food nobody has paid for yet. Adding to
        // it re-prices the order and hands back to Billing, which sends
        // everything to the kitchen once payment clears.
        const isUnpaidTakeaway =
          existingOrder.orderType === "TAKEAWAY" &&
          existingOrder.status !== "COMPLETED";

        if (isUnpaidTakeaway) {
          setCart([]);
          navigate(`/billing?orderId=${existingOrder.id}`);
          return;
        }

        if (newItemIds.length > 0) {
          // sendToKitchen returns ONE kot (single station) or an array
          // (several stations) — normalise, then remember exactly which
          // tickets this round created.
          const sent = await sendToKitchen(existingOrder.id, newItemIds);
          const sentKots = Array.isArray(sent) ? sent : [sent];
          setPrintKotIds(sentKots.map((k) => k?.id).filter(Boolean));
          setPrintKotOrderId(existingOrder.id);
        }

        setLastOrder(existingOrder);
        setShowSuccessToast(true);
        setCart([]);
        // Re-pull the order so "Already ordered" includes this round.
        setOrderReloadKey((n) => n + 1);
        return;
      }

      if (orderType === "TAKEAWAY") {
        // Takeaway is NOT offline-capable (see offlineQueue.js's file
        // header) — billing needs live payment-gateway state, so this
        // always goes straight to the network and hands off to Billing
        // immediately.
        //
        // Deliberately createOrder, NOT placeOrderAndSendToKitchen:
        // takeaway is paid up front, and the kitchen shouldn't start
        // cooking food that hasn't been paid for and might be abandoned at
        // the counter. The send-to-kitchen and the KOT print both happen in
        // Billings.jsx the moment payment clears.
        //
        // (This deliberately reverses an earlier change that sent takeaway
        // at placement time. That was made so takeaway would appear on the
        // Kitchen Display at all — it still does, just from payment onward
        // rather than from order entry.)
        const order = await createOrder({
          orderType,
          counterId: billingCounter.counter?.id || null,
          kitchenBranchId: selectedKitchenBranchId || null,
          ...crmCustomerFields(),
          items,
        });
        setCart([]);
        setCustomer(null);
        navigate(`/billing?orderId=${order.id}`);
        return;
      }

      if (orderType === "ONLINE") {
        // Online Orders: the backend's OrderType enum has no separate
        // "ONLINE" value — it's recorded as a normal DELIVERY order,
        // tagged with which platform via onlinePlatformId. "ONLINE" only
        // exists as a UI-level distinction (a third tab) on top of that.
        if (!selectedPlatformId) {
          throw new Error("Select which platform this order is from.");
        }
        // FIX: online/delivery orders should land on the Kitchen Display
        // like Dine In, NOT jump straight to Billing — payment for these
        // is collected separately (on delivery, or whenever the platform
        // settles), not at order-placement time. So this now mirrors the
        // Dine In success path below (toast + clear cart, stay on this
        // screen) instead of navigating to /billing.
        const order = await placeOrderAndSendToKitchen({
          orderType: "DELIVERY",
          counterId: billingCounter.counter?.id || null,
          onlinePlatformId: selectedPlatformId,
          kitchenBranchId: selectedKitchenBranchId || null,
          ...crmCustomerFields(),
          // Saves re-typing: the customer's saved address becomes the
          // delivery address on the order.
          ...(crmEnabled && customer?.address
            ? { deliveryAddress: [customer.address, customer.city].filter(Boolean).join(", ") }
            : {}),
          items,
        });
        // Online orders go straight to the kitchen, so the ticket prints now.
        setPrintKotIds(null);
        setPrintKotOrderId(order.id);
        setLastOrder(order);
        setShowSuccessToast(true);
        setCart([]);
        setCustomer(null);
        setSelectedPlatformId("");
        return;
      }

      // Display-only metadata for the Kitchen Display Screen to render a
      // "this order exists, still syncing" ticket while offline — never
      // sent to the server (see placeDineInOrder's ticketMeta param and
      // getQueuedKots() in offline/offlineQueue.js).
      const ticketMeta = {
        orderType,
        tableName: selectedTable?.name || null,
        kitchenBranchId: selectedKitchenBranchId || null,
        kitchenBranchName:
          kitchenBranches.find((k) => k.id === selectedKitchenBranchId)?.name ||
          null,
        items: cart.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          notes: i.notes || null,
          sellingPrice: i.sellingPrice,
          kitchenSectionId: i.kitchenSectionId,
          kitchenSectionName: i.kitchenSectionName,
        })),
      };

      // Dine-in: goes through the offline queue. placeDineInOrder tries the
      // real network call first (the same atomic create+send-to-kitchen
      // endpoint as before, just as one call instead of two) and only
      // falls back to the local IndexedDB queue on a genuine connectivity
      // failure — see offlineQueue.js.
      const { order, queuedOffline } = await placeDineInOrder(
        {
          orderType,
          tableId,
          counterId: billingCounter.counter?.id || null,
          kitchenBranchId: selectedKitchenBranchId || null,
          ...crmCustomerFields(),
          // Seats the reservation this table was confirmed for (same
          // customer). Omitted for walk-ins / different customers.
          ...(linkedReservationId ? { reservationId: linkedReservationId } : {}),
          items,
        },
        ticketMeta,
      );

      setLastOrder(order);
      setShowSuccessToast(true);
      if (queuedOffline) {
        // Placed offline: there's no server order id yet, so there are no
        // KitchenOrder rows to fetch and print. The ticket prints from the
        // Kitchen Display once the order syncs.
        setError(null); // not an error state — informational, shown via the toast
      } else {
        // Dine-in went to the kitchen atomically with the order, so print now.
        setPrintKotIds(null);
        setPrintKotOrderId(order.id);
      }
      setCart([]);
      setCustomer(null);
      setSelectedTable(null);
      setLinkedReservationId(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setPlacing(false);
      submittingRef.current = false;
    }
  }

  const cartCount = cart.reduce((n, i) => n + i.quantity, 0);
  const cartSubtotal = cart.reduce(
    (sum, i) =>
      sum +
      (Number(i.sellingPrice) +
        (i.addOns || []).reduce(
          (s, a) => s + Number(a.price) * a.quantity,
          0,
        )) *
        i.quantity,
    0,
  );

  // RESPONSIVE LAYOUT
  // ─────────────────────────────────────────────────────────────
  // This used to be `h-screen` inside AdminLayout (which already has its own
  // header + padding), so the page was always taller than the viewport and
  // scrolled twice. And the menu/ticket split kicked in at md (768px) with a
  // fixed 360px ticket — on a portrait tablet (~800px) that left the menu
  // grid ~230px wide, so tiles were squeezed to ~65px and names were cut off.
  //
  //   phone / tablet portrait (< 1024px): menu full width, ticket below it,
  //                                       floating "View order" bar
  //   tablet landscape / laptop (≥ 1024): menu + 340px ticket side by side
  //   desktop (≥ 1280):                   menu + 380px ticket
  //
  // Sticky offsets: the app header is ~102px tall below xl (lookups get their
  // own row) and ~57px at xl and up.
  return (
    <div className="flex flex-col rounded-2xl border border-[#E7EAE1] bg-white dark:border-[#262B24] dark:bg-[#12160F]">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-[#E7EAE1] bg-white px-4 py-3 sm:px-6 dark:border-[#262B24] dark:bg-[#171C17]">
        <h1 className="font-mono text-base font-bold text-[#1F2937] sm:text-lg dark:text-white">
          POS · New Order
        </h1>
        <CounterPicker {...billingCounter} />
      </header>

      <SuccessToast
        show={showSuccessToast}
        title={
          lastOrder?.status === "QUEUED_OFFLINE"
            ? "Order saved on this device"
            : undefined
        }
        message={
          lastOrder?.status === "QUEUED_OFFLINE"
            ? "No connection — it'll sync to the kitchen automatically once you're back online."
            : lastOrder
              ? `Order ${lastOrder.orderNumber}`
              : undefined
        }
        onClose={() => setShowSuccessToast(false)}
      />

      {orderType === "DINE_IN" && (
        <div className="border-b border-[#E7EAE1] bg-white px-4 py-3 sm:px-6 dark:border-[#262B24] dark:bg-[#171C17]">
          <TableStrip
            selectedTableId={tableId}
            initialFloorId={deepLinkFloorId}
            onSelect={handleSelectTable}
          />
        </div>
      )}

      {pendingReservedTable && (
        <ReservedTableConfirmModal
          open
          table={pendingReservedTable}
          reservation={pendingReservedTable.upcomingReservation}
          onSameCustomer={() => confirmReservedTable(true)}
          onDifferentCustomer={() => confirmReservedTable(false)}
          onCancel={() => setPendingReservedTable(null)}
        />
      )}

      <div
        className={`grid grid-cols-1 gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_380px] ${
          cart.length > 0 ? "pb-24 lg:pb-4" : ""
        }`}
      >
        <div className="h-[68dvh] min-h-[420px] overflow-hidden rounded-2xl border border-[#E7EAE1] bg-white lg:sticky lg:top-[7.5rem] lg:h-[calc(100dvh-9rem)] lg:min-h-[480px] xl:top-[4.75rem] xl:h-[calc(100dvh-6.5rem)] dark:border-[#262B24] dark:bg-[#171C17]">
          <MenuBrowser onAddItem={addItem} />
        </div>

        {printKotOrderId && (
          <KotPrintModal
            key={`${printKotOrderId}:${(printKotIds || []).join(",")}`}
            orderId={printKotOrderId}
            kotIds={printKotIds}
            onClose={() => {
              setPrintKotOrderId(null);
              setPrintKotIds(null);
            }}
          />
        )}

        <div
          ref={ticketRef}
          className="scroll-mt-28 lg:sticky lg:top-[7.5rem] lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto xl:top-[4.75rem] xl:max-h-[calc(100dvh-6.5rem)]"
        >
        <OrderTicket
          orderType={orderType}
          onChangeOrderType={setOrderType}
          tableSelected={!!tableId}
          kitchenBranches={kitchenBranches}
          selectedKitchenBranchId={selectedKitchenBranchId}
          onChangeKitchenBranch={setSelectedKitchenBranchId}
          existingOrder={existingOrder}
          loadingExistingOrder={loadingExistingOrder}
          crmEnabled={crmEnabled}
          customer={customer}
          onChangeCustomer={handleCustomerChange}
          customerRequired={customerRequired}
          showCustomerInsights={crmConfig?.showInsightsOnPos !== false}
          linkingCustomer={linkingCustomer}
          onlinePlatforms={onlinePlatforms}
          selectedPlatformId={selectedPlatformId}
          onChangePlatform={setSelectedPlatformId}
          onAddPlatform={handleAddPlatform}
          addingPlatform={addingPlatform}
          onEditPlatform={handleEditPlatform}
          onDeletePlatform={handleDeletePlatform}
          savingPlatform={savingPlatform}
          cart={cart}
          onIncrement={increment}
          onDecrement={decrement}
          onRemove={remove}
          onNoteChange={setNote}
          onEditAddOns={editAddOns}
          onPlaceOrder={placeOrder}
          placing={placing}
          error={error}
        />
        </div>
      </div>

      {/* Floating cart bar — phones and portrait tablets only. */}
      {cart.length > 0 && !ticketInView && (
        <button
          type="button"
          onClick={() =>
            ticketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-between gap-3 rounded-2xl bg-[#3FA34D] px-5 py-3.5 text-white shadow-xl shadow-black/20 sm:inset-x-6 lg:hidden dark:bg-[#43B75A]"
        >
          <span className="text-sm font-semibold">
            {cartCount} {cartCount === 1 ? "item" : "items"}
          </span>
          <span className="flex items-center gap-2 text-sm font-semibold">
            <span className="font-mono">₹{cartSubtotal.toFixed(0)}</span>
            <span>View order →</span>
          </span>
        </button>
      )}
    </div>
  );
}