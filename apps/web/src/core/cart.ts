import type { CatalogItem } from "./ports";
import type { CartLine } from "./types";

/**
 * Cart tools (task 1.7). Pure helpers: each returns a new cart. Prices are copied from the
 * catalog item, never passed in, so no caller can set one.
 */
export function addToCart(cart: CartLine[], item: CatalogItem, qty = 1): CartLine[] {
  if (!Number.isInteger(qty) || qty < 1) throw new Error(`quantity must be a positive whole number, got ${qty}`);
  const existing = cart.find((l) => l.id === item.id);
  if (existing) {
    return cart.map((l) => (l.id === item.id ? { ...l, qty: l.qty + qty, unitPrice: item.price } : l));
  }
  return [...cart, { id: item.id, label: item.label, unitPrice: item.price, qty }];
}

export const removeFromCart = (cart: CartLine[], id: string): CartLine[] => cart.filter((l) => l.id !== id);

export const cartTotal = (cart: CartLine[]): number => cart.reduce((sum, l) => sum + l.unitPrice * l.qty, 0);
