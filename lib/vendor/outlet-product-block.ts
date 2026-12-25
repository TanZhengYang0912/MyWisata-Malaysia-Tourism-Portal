type PickBlock = { type: string; productMode?: string; productIds?: string[] };

/** Hand-picked listings in the order the manager chose, without any that cannot be sold right now. */
export function pickedProducts<T extends { id: string }>(block: PickBlock, products: readonly T[]): T[] {
  if (block.type !== 'product_grid' || block.productMode !== 'manual') return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  return (block.productIds ?? []).flatMap((id) => byId.get(id) ?? []);
}
