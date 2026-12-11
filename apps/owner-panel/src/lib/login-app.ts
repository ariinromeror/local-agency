import { cleanOtp, isEmail, loginErrorText, normalizeEmail } from "./login";
import {
  clearPendingLogin,
  readPendingLogin,
  savePendingLogin,
} from "./pending-login";
import { getAccessToken, getSupabase } from "./session";

/** Segundos que hay que esperar antes de pedir otro código (Supabase pone 60 por defecto). */
const RESEND_SECONDS = 60;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Falta #${id}`);
  return node as T;
}

/**
 * Pantalla /entrar: correo → código de 6 dígitos → panel.
 * Lo primero es impedir el envío nativo de los formularios (el correo nunca debe acabar en la URL);
 * si algo falla al arrancar, la persona ve un mensaje en vez de una pantalla muerta.
 */
export async function initLogin(): Promise<void> {
  for (const form of document.querySelectorAll("form")) {
    form.addEventListener("submit", (event) => event.preventDefault());
  }
  try {
    await setupLogin();
  } catch {
    const box = document.getElementById("login-error");
    if (box) {
      box.textContent = loginErrorText(null);
      box.hidden = false;
    }
  }
}

async function setupLogin(): Promise<void> {
  // Si ya hay sesión, no hace falta entrar otra vez.
  if (await getAccessToken()) {
    location.replace("/");
    return;
  }

  const emailForm = byId<HTMLFormElement>("email-form");
  const codeForm = byId<HTMLFormElement>("code-form");
  const emailInput = byId<HTMLInputElement>("email");
  const codeInput = byId<HTMLInputElement>("code");
  const sendBtn = byId<HTMLButtonElement>("send-btn");
  const verifyBtn = byId<HTMLButtonElement>("verify-btn");
  const resendBtn = byId<HTMLButtonElement>("resend-btn");
  const resendHint = byId<HTMLParagraphElement>("resend-hint");
  const changeBtn = byId<HTMLButtonElement>("change-email-btn");
  const sentTo = byId<HTMLElement>("sent-to");
  const errorBox = byId<HTMLParagraphElement>("login-error");

  let email = "";
  let timer: number | undefined;

  const showError = (text: string) => {
    errorBox.textContent = text;
    errorBox.hidden = false;
  };
  const clearError = () => {
    errorBox.textContent = "";
    errorBox.hidden = true;
  };

  const stopCountdown = () => {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
  };
  const startCountdown = (from = RESEND_SECONDS) => {
    stopCountdown();
    let left = from;
    const paint = () => {
      resendBtn.disabled = left > 0;
      resendHint.hidden = left <= 0;
      resendHint.textContent = `Puedes pedir otro en ${left} s`;
    };
    paint();
    if (left <= 0) return;
    timer = window.setInterval(() => {
      left -= 1;
      paint();
      if (left <= 0) stopCountdown();
    }, 1000);
  };

  /** Pide el código a Supabase. Devuelve true si salió bien. */
  const sendCode = async (): Promise<boolean> => {
    const { error } = await getSupabase().auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (error) {
      showError(loginErrorText(error));
      return false;
    }
    return true;
  };

  const showStep2 = (countdownFrom = RESEND_SECONDS) => {
    emailForm.classList.add("hidden");
    codeForm.classList.remove("hidden");
    codeForm.classList.add("flex");
    sentTo.textContent = email;
    codeInput.value = "";
    startCountdown(countdownFrom);
    codeInput.focus();
  };

  emailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const value = normalizeEmail(emailInput.value);
    if (!isEmail(value)) {
      showError("Escribe un correo válido, por ejemplo nombre@gmail.com.");
      emailInput.focus();
      return;
    }
    email = value;
    sendBtn.disabled = true;
    sendBtn.textContent = "Enviando…";
    try {
      if (await sendCode()) {
        savePendingLogin(localStorage, email, Date.now());
        showStep2();
      }
    } catch {
      showError(loginErrorText(null));
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = "Enviarme el código";
    }
  });

  codeInput.addEventListener("input", () => {
    const cleaned = cleanOtp(codeInput.value);
    if (cleaned !== codeInput.value) codeInput.value = cleaned;
  });

  codeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const token = cleanOtp(codeInput.value);
    if (token.length !== 6) {
      showError("Escribe los 6 dígitos del código.");
      codeInput.focus();
      return;
    }
    verifyBtn.disabled = true;
    verifyBtn.textContent = "Entrando…";
    try {
      const { error } = await getSupabase().auth.verifyOtp({
        email,
        token,
        type: "email",
      });
      if (error) {
        showError(loginErrorText(error));
        return;
      }
      clearPendingLogin(localStorage);
      location.replace("/");
    } catch {
      showError(loginErrorText(null));
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = "Entrar";
    }
  });

  resendBtn.addEventListener("click", async () => {
    clearError();
    resendBtn.disabled = true;
    try {
      if (await sendCode()) {
        savePendingLogin(localStorage, email, Date.now());
        codeInput.value = "";
        codeInput.focus();
      }
    } catch {
      showError(loginErrorText(null));
    } finally {
      startCountdown();
    }
  });

  changeBtn.addEventListener("click", () => {
    clearPendingLogin(localStorage);
    clearError();
    stopCountdown();
    codeForm.classList.add("hidden");
    codeForm.classList.remove("flex");
    emailForm.classList.remove("hidden");
    emailInput.value = email;
    emailInput.focus();
  });

  // La app instalada puede haberse recargado mientras se buscaba el código en el correo.
  const pending = readPendingLogin(localStorage, Date.now());
  if (pending) {
    email = pending.email;
    emailInput.value = email;
    const waited = Math.floor((Date.now() - pending.sentAt) / 1000);
    showStep2(Math.max(0, RESEND_SECONDS - waited));
  }
}
