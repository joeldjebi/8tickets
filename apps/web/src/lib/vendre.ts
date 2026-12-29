/** Ce que renvoient les outils de vente d'un événement. */
export interface Promotion {
  url: string;
  /** Le super admin permet-il les réductions sur cet événement ? */
  allowed: boolean;
  promos: { id: string; code: string; percent: number | null; amountXof: number | null; oneFree: boolean; categories: string[] | null; maxSeats: number | null; endsAt: string | null; active: boolean; seats: number; discountXof: number; ticketsXof: number }[];
  links: { id: string; name: string; code: string; url: string; clicks: number; orders: number; seats: number; ticketsXof: number }[];
  waiting: { total: number; told: number };
}
export interface Invite {
  id: string;
  name: string;
  email: string | null;
  mailed: boolean;
  cancelled: boolean;
  category: string;
  places: string[];
  entered: number;
}
export interface Papiers {
  /** Places non numérotées : pas de billets papier avec QR code. */
  libre: boolean;
  room: { category: string; color: string; priceXof: number; total: number; free: number }[];
  batches: { id: string; label: string; category: string; priceXof: number; createdAt: string; total: number; void: number; entered: number; sold: number }[];
}
