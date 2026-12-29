/** Vente telle qu'elle est maintenant : une ouverture programmée et passée compte comme ouverte. */
export function saleOf(e: { salesOpen: boolean; salesOpenAt: Date | null }) {
  const salesOpen =
    e.salesOpen || (!!e.salesOpenAt && e.salesOpenAt <= new Date());
  return { salesOpen, salesOpenAt: salesOpen ? null : e.salesOpenAt };
}
