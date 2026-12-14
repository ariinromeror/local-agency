/**
 * Casilla que se guarda sola al salir de ella (solo si cambió).
 * El aviso va en `data-saved` (✓ 2 s) o `data-error` (texto); la hoja de estilos los pinta.
 * Si hay un `.cell-msg` en el mismo contenedor, ahí se escribe el error.
 */
const SAVED_MS = 2000;

export function attachCellSave(
  input: HTMLInputElement | HTMLSelectElement,
  save: (value: string) => Promise<string | null>,
): void {
  let saved = input.value;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const message = (text: string): void => {
    const slot = input.parentElement?.querySelector(".cell-msg");
    if (slot) slot.textContent = text;
  };
  const clear = (): void => {
    clearTimeout(timer);
    delete input.dataset["saved"];
    delete input.dataset["error"];
    input.removeAttribute("aria-invalid");
    input.title = "";
    message("");
  };

  const commit = async (): Promise<void> => {
    if (busy || input.value === saved) return;
    busy = true;
    const value = input.value;
    clear();
    let error: string | null;
    try {
      error = await save(value);
    } catch {
      error = "No se pudo guardar. Inténtalo otra vez.";
    }
    busy = false;
    if (error === null) {
      saved = value;
      input.dataset["saved"] = "true";
      timer = setTimeout(clear, SAVED_MS);
    } else {
      input.dataset["error"] = error;
      input.setAttribute("aria-invalid", "true");
      input.title = error;
      message(error);
    }
  };

  input.addEventListener("change", () => void commit());
  input.addEventListener("blur", () => void commit());
  input.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Escape") return;
    input.value = saved;
    clear();
  });
}
