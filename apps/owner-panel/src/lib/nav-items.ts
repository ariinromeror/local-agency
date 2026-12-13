/** Menú del panel: una sola lista que pintan el menú fijo (desde 1024 px) y el cajón (por debajo). */

export type NavKey =
  | "inicio"
  | "pedidos"
  | "catalogo"
  | "ventas"
  | "vender"
  | "platos"
  | "compras"
  | "gastos"
  | "resumen"
  | "reservas"
  | "mi-tienda"
  | "publicar"
  | "ajustes";

type NavItem = {
  key: NavKey;
  href: string;
  label: string;
  /** Contenido interno de un SVG de 24×24 (trazos); texto fijo escrito aquí, nunca de fuera. */
  icon: string;
};

type NavGroup = {
  title: string;
  /** Si lo lleva, el grupo solo se muestra a negocios de ese rubro (id de packages/templates). */
  onlyVertical?: string;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Gestión",
    items: [
      {
        key: "inicio",
        href: "/",
        label: "Inicio",
        icon: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>',
      },
      {
        key: "pedidos",
        href: "/pedidos",
        label: "Pedidos",
        icon: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
      },
      {
        key: "catalogo",
        href: "/catalogo",
        label: "Catálogo",
        icon: '<path d="M20 7 12 3 4 7v10l8 4 8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>',
      },
      {
        key: "ventas",
        href: "/ventas",
        label: "Ventas",
        icon: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
      },
    ],
  },
  {
    title: "Mi cocina",
    onlyVertical: "restaurante",
    items: [
      {
        key: "vender",
        href: "/vender",
        label: "Vender",
        icon: '<path d="M4 7h16l-1.5 11a2 2 0 0 1-2 1.7H7.5a2 2 0 0 1-2-1.7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
      },
      {
        key: "platos",
        href: "/platos",
        label: "Platos",
        icon: '<path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10"/><path d="M17 21V3c-2.5 1.5-4 4.5-4 8h4"/>',
      },
      {
        key: "compras",
        href: "/compras",
        label: "Compras",
        icon: '<path d="M3 4h2l2.4 11h10.2L20 8H6"/><circle cx="9" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>',
      },
      {
        key: "reservas",
        href: "/reservas",
        label: "Reservas",
        icon: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>',
      },
      {
        key: "gastos",
        href: "/gastos",
        label: "Gastos",
        icon: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
      },
      {
        key: "resumen",
        href: "/resumen",
        label: "Resumen",
        icon: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
      },
    ],
  },
  {
    title: "Mi negocio",
    items: [
      {
        key: "mi-tienda",
        href: "/mi-tienda",
        label: "Mi tienda",
        icon: '<path d="M4 9 5.5 4h13L20 9"/><path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9"/><path d="M5 12v8h14v-8"/><path d="M10 20v-4h4v4"/>',
      },
      {
        key: "publicar",
        href: "/publicar",
        label: "Publicar",
        icon: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v4h16v-4"/>',
      },
      {
        key: "ajustes",
        href: "/ajustes",
        label: "Ajustes",
        icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
      },
    ],
  },
];
