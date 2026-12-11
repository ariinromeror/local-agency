import { PhotoError, coverPhoto } from "@local-saas-engine/core/photo";
import { uploadPhoto } from "./catalog-data";
import { apiErrorText, OwnerApiError, ownerFetch } from "./api";
import {
  applyFailure,
  byId,
  classifyError,
  initBands,
  type Flags,
} from "./panel-common";
import { initPublishState } from "./publish-state-app";
import {
  coverSavedText,
  settingsErrorText,
  validateSettings,
  type SettingsField,
  type SettingsValues,
} from "./settings-view";

const FIELD_IDS: Record<SettingsField, string> = {
  tagline: "s-tagline",
  hours: "s-hours",
  address: "s-address",
  whatsapp: "s-whatsapp",
  payment: "s-payment",
};

/** Pantalla /ajustes: nombre, lema, horario, dirección, WhatsApp y cómo pagar de la tienda. */
export async function initSettings(): Promise<void> {
  const status = byId("set-status");
  const form = byId<HTMLFormElement>("set-form");
  const errorBox = byId("set-error");
  const note = byId("set-note");
  const saveBtn = byId<HTMLButtonElement>("s-save");
  const publishState = initPublishState(byId("set-publish-state"), "settings");
  const input = (id: string) =>
    byId<HTMLInputElement | HTMLTextAreaElement>(id);

  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());
  let loaded = false;
  let saving = false;
  let coverUrl = "";
  const coverImg = byId<HTMLImageElement>("s-cover-img");
  const coverSample = byId("s-cover-sample");
  const coverMsg = byId("s-cover-msg");
  const coverFile = byId<HTMLInputElement>("s-cover-file");
  const coverChange = byId<HTMLButtonElement>("s-cover-change");
  const coverRemove = byId<HTMLButtonElement>("s-cover-remove");

  function sync(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly);
    saveBtn.disabled = flags.readOnly || flags.blocked || saving;
    coverChange.disabled = flags.readOnly || flags.blocked || saving;
    coverRemove.disabled = flags.readOnly || flags.blocked || saving;
  }

  function showCover(url: string): void {
    coverUrl = url;
    coverImg.hidden = url === "";
    if (url !== "") coverImg.src = url;
    coverSample.hidden = url !== "";
    coverRemove.hidden = url === "";
  }

  function fill(v: SettingsValues): void {
    input("s-name").value = v.nombre_negocio;
    input("s-tagline").value = v.mensaje_bienvenida;
    input("s-hours").value = v.horarios;
    input("s-address").value = v.direccion;
    input("s-whatsapp").value = v.whatsapp;
    input("s-payment").value = v.texto_pago;
    showCover(v.portada_url ?? "");
  }

  function read(): SettingsValues {
    return {
      nombre_negocio: input("s-name").value,
      mensaje_bienvenida: input("s-tagline").value,
      horarios: input("s-hours").value,
      direccion: input("s-address").value,
      whatsapp: input("s-whatsapp").value,
      texto_pago: input("s-payment").value,
      portada_url: coverUrl,
    };
  }

  async function load(): Promise<void> {
    try {
      fill(await ownerFetch<SettingsValues>("/settings"));
      loaded = true;
      flags.offline = false;
      bands.setError(null);
      status.hidden = true;
      form.hidden = false;
    } catch (err) {
      applyFailure(classifyError(err), flags, bands);
      if (!loaded) status.textContent = "No pudimos cargar tus ajustes.";
    }
    sync();
    void publishState.refresh();
  }

  /** Guarda todo el formulario; `message` es el aviso de éxito. */
  async function save(
    values: SettingsValues,
    message: string,
  ): Promise<boolean> {
    saving = true;
    sync();
    try {
      fill(
        await ownerFetch<SettingsValues>("/settings", {
          method: "PUT",
          body: JSON.stringify(values),
        }),
      );
      note.textContent = message;
      note.hidden = false;
      void publishState.refresh();
      return true;
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return false;
      errorBox.textContent =
        failure.kind === "offline"
          ? apiErrorText("offline")
          : failure.kind === "readonly"
            ? apiErrorText("tenant_read_only")
            : failure.kind === "blocked" || failure.kind === "error"
              ? failure.text
              : apiErrorText(
                  err instanceof OwnerApiError ? err.code : "request_failed",
                );
      errorBox.hidden = false;
      return false;
    } finally {
      saving = false;
      sync();
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    note.hidden = true;
    errorBox.hidden = true;
    const values = read();
    const bad = validateSettings(values);
    if (bad) {
      errorBox.textContent = settingsErrorText(bad);
      errorBox.hidden = false;
      byId(FIELD_IDS[bad]).focus();
      return;
    }
    await save(values, "Guardado. Para verlo en tu tienda, ve a Publicar.");
  });

  coverChange.addEventListener("click", () => coverFile.click());
  coverFile.addEventListener("change", async () => {
    const file = coverFile.files?.[0];
    coverFile.value = "";
    if (!file || saving) return;
    note.hidden = true;
    errorBox.hidden = true;
    const values = read();
    const bad = validateSettings(values);
    if (bad) {
      errorBox.textContent = settingsErrorText(bad);
      errorBox.hidden = false;
      byId(FIELD_IDS[bad]).focus();
      return;
    }
    coverMsg.textContent = "Subiendo tu foto…";
    coverMsg.hidden = false;
    saving = true;
    sync();
    let url: string;
    try {
      url = await uploadPhoto(await coverPhoto(file));
    } catch (err) {
      errorBox.textContent =
        err instanceof PhotoError && err.reason === "too_large"
          ? "La foto es muy pesada. Prueba con otra."
          : "No pudimos subir la foto. Prueba con otra o inténtalo de nuevo.";
      errorBox.hidden = false;
      return;
    } finally {
      coverMsg.hidden = true;
      saving = false;
      sync();
    }
    await save({ ...values, portada_url: url }, coverSavedText());
  });
  coverRemove.addEventListener("click", async () => {
    if (saving) return;
    note.hidden = true;
    errorBox.hidden = true;
    const values = read();
    const bad = validateSettings(values);
    if (bad) {
      errorBox.textContent = settingsErrorText(bad);
      errorBox.hidden = false;
      byId(FIELD_IDS[bad]).focus();
      return;
    }
    await save({ ...values, portada_url: "" }, coverSavedText());
  });

  await load();
}
