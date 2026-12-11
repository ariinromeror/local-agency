/** Anchura desde la que el menú es fijo (igual que `lg:` de Tailwind). */
const WIDE = "(min-width: 1024px)";

/**
 * Cajón del menú (por debajo de 1024 px): se abre desde el botón de la cabecera y se cierra con su
 * botón, con Escape (lo hace el `<dialog>`), pulsando fuera del panel o al elegir una sección.
 * Al cerrarse, el foco vuelve al botón que lo abrió.
 */
export function initNavDrawer(): void {
  const dialog = document.getElementById("nav-drawer");
  const opener = document.getElementById("nav-open");
  if (!(dialog instanceof HTMLDialogElement) || !opener) return;

  const sync = (): void => {
    opener.setAttribute("aria-expanded", String(dialog.open));
  };

  opener.addEventListener("click", () => {
    if (!dialog.open) dialog.showModal();
    sync();
  });

  document
    .getElementById("nav-close")
    ?.addEventListener("click", () => dialog.close());

  dialog.addEventListener("click", (event) => {
    const target = event.target;
    // Pulsar el propio diálogo = pulsar fuera del panel; un enlace = elegir una sección.
    if (
      target === dialog ||
      (target instanceof Element && target.closest("a"))
    ) {
      dialog.close();
    }
  });

  // Escape y `close()` terminan aquí: se actualiza el botón y se devuelve el foco.
  dialog.addEventListener("close", () => {
    sync();
    opener.focus();
  });

  // Si la pantalla pasa a ser ancha (girar la tablet) con el cajón abierto, se cierra solo.
  matchMedia(WIDE).addEventListener("change", (event) => {
    if (event.matches && dialog.open) dialog.close();
  });
}
