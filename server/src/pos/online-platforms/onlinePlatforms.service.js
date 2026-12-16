// server/src/pos/online-platforms/onlinePlatforms.service.js
//
// Online Orders feature — CRUD for OnlinePlatform, the list of aggregator
// names (Swiggy, Zomato, etc.) staff can tag a manually-keyed-in order
// with. This is NOT a live aggregator integration (no menu sync, no
// webhooks, no automatic order import) — that's explicitly deferred (see
// the build plan's Phase 4). This just lets an order be labeled as coming
// from one of these platforms, so it can be visually distinguished on the
// Kitchen Display and grouped in reports.
import prisma from "../../config/prisma.js";

export async function listPlatforms({ activeOnly } = {}, outletId) {
  return prisma.onlinePlatform.findMany({
    where: {
      outletId,
      ...(activeOnly === "true" || activeOnly === true ? { isActive: true } : {}),
    },
    orderBy: { name: "asc" },
  });
}

export async function getPlatformById(id, outletId) {
  return prisma.onlinePlatform.findFirst({ where: { id, outletId } });
}

// Unlike BillingCounter (Owner/Admin only), any POS role can add a new
// platform on the fly from the order screen's dropdown — a cashier
// shouldn't have to find an Owner just to add "Zomato" to the list the
// first time an order comes in from it.
export async function createPlatform({ name }, outletId) {
  if (!name || !name.trim()) {
    const err = new Error("Platform name is required.");
    err.statusCode = 400;
    throw err;
  }
  const trimmed = name.trim();

  // A platform that was deleted while it still had past orders is kept as
  // an inactive row (see deletePlatform). Adding the same name again just
  // brings that row back instead of failing on the unique constraint.
  const inactive = await prisma.onlinePlatform.findFirst({
    where: { outletId, name: trimmed, isActive: false },
  });
  if (inactive) {
    return prisma.onlinePlatform.update({ where: { id: inactive.id }, data: { isActive: true } });
  }

  try {
    return await prisma.onlinePlatform.create({ data: { outletId, name: trimmed } });
  } catch (err) {
    if (err.code === "P2002") {
      const dup = new Error(`"${trimmed}" is already in the list.`);
      dup.statusCode = 409;
      throw dup;
    }
    throw err;
  }
}

export async function updatePlatform(id, { name, isActive }, outletId) {
  const existing = await prisma.onlinePlatform.findFirst({ where: { id, outletId } });
  if (!existing) {
    const err = new Error("Platform not found");
    err.statusCode = 404;
    throw err;
  }
  if (name !== undefined && !String(name).trim()) {
    const err = new Error("Platform name is required.");
    err.statusCode = 400;
    throw err;
  }
  try {
    return await prisma.onlinePlatform.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
    });
  } catch (err) {
    if (err.code === "P2002") {
      const dup = new Error(`"${String(name ?? "").trim()}" is already in the list.`);
      dup.statusCode = 409;
      throw dup;
    }
    throw err;
  }
}

// Delete from the POS dropdown. A platform that has never been used on an
// order is removed outright. One that HAS past orders is only deactivated
// (hidden from the dropdown) so those orders stay attributable to a real
// platform name in reports and the Kitchen Display — same reasoning as
// BillingCounter. Either way it disappears from the active list.
export async function deletePlatform(id, outletId) {
  const existing = await prisma.onlinePlatform.findFirst({
    where: { id, outletId },
    include: { _count: { select: { orders: true } } },
  });
  if (!existing) {
    const err = new Error("Platform not found");
    err.statusCode = 404;
    throw err;
  }
  if (existing._count.orders === 0) {
    await prisma.onlinePlatform.delete({ where: { id } });
    return { id, deleted: true };
  }
  const platform = await prisma.onlinePlatform.update({ where: { id }, data: { isActive: false } });
  return { ...platform, deleted: false };
}

// Kept for any existing caller that only wants to hide a platform.
export async function deactivatePlatform(id, outletId) {
  const existing = await prisma.onlinePlatform.findFirst({ where: { id, outletId } });
  if (!existing) {
    const err = new Error("Platform not found");
    err.statusCode = 404;
    throw err;
  }
  return prisma.onlinePlatform.update({ where: { id }, data: { isActive: false } });
}