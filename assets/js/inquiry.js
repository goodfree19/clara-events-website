const form = document.querySelector("[data-inquiry]");
const fields = [...form.querySelectorAll(".field input, .field textarea")];
const status = form.querySelector(".form-status");
const send = form.querySelector('button[type="submit"]');
const unavailable = "The inquiry form is unavailable right now. Try again or contact Clara Events directly.";
const minimumTokenAge = 2000;
const maximumTokenAge = 119 * 60 * 1000;
let lastAttempt;
let readyToken;
let readinessRequest;

function showStatus(message, state) {
  status.textContent = message;
  status.dataset.state = state;
}

function showError(field, message = "") {
  const error = document.getElementById(`${field.id}-error`);
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
}

function validate(field) {
  if (field.name === "name" && !field.value.trim()) return "Enter your full name.";
  if (field.name === "email" && !field.validity.valid) return "Enter a valid email address.";
  if (field.name === "guests" && !field.validity.valid) return "Enter a whole number between 1 and 1,000,000.";
  if (field.name === "event_date" && !field.validity.valid) return "Enter a valid date.";
  return field.validity.valid ? "" : field.validationMessage;
}

async function requestJson(options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(form.action, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      ...options,
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) throw new Error("Unexpected inquiry response");
    const result = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Invalid inquiry response");
    return { response, result };
  } finally {
    clearTimeout(timeout);
  }
}

function getReadyToken() {
  if (readyToken && performance.now() - readyToken.receivedAt < maximumTokenAge) {
    return Promise.resolve(readyToken);
  }
  readinessRequest ??= requestJson().then(({ response, result }) => {
    if (!response.ok || result.available !== true || typeof result.form_token !== "string" || !result.form_token) {
      return null;
    }
    readyToken = { value: result.form_token, receivedAt: performance.now() };
    return readyToken;
  }).catch(() => null).finally(() => {
    readinessRequest = undefined;
  });
  return readinessRequest;
}

async function postWithToken(body) {
  const token = await getReadyToken();
  if (!token) return null;
  const wait = minimumTokenAge - (performance.now() - token.receivedAt);
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(wait)));
  body.set("form_token", token.value);
  return requestJson({ method: "POST", body });
}

for (const field of fields) {
  field.addEventListener("input", () => {
    if (field.hasAttribute("aria-invalid") && !validate(field)) showError(field);
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (send.disabled) return;
  showStatus("", "");
  let firstInvalid;
  for (const field of fields) {
    const message = validate(field);
    showError(field, message);
    if (message && !firstInvalid) firstInvalid = field;
  }
  if (firstInvalid) {
    showStatus("Check the highlighted fields and try again.", "error");
    firstInvalid.focus();
    return;
  }
  send.disabled = true;
  send.textContent = "Sending…";
  try {
    const body = new URLSearchParams(new FormData(form));
    const values = body.toString();
    if (typeof globalThis.crypto?.randomUUID === "function") {
      if (lastAttempt?.values !== values) lastAttempt = { values, key: crypto.randomUUID() };
      body.set("request_id", lastAttempt.key);
    }
    let reply = await postWithToken(body);
    if (reply?.response.status === 403 && reply.result.code === "form_token") {
      readyToken = undefined;
      reply = await postWithToken(body);
    }
    if (!reply) {
      showStatus(unavailable, "error");
      return;
    }
    const { response, result } = reply;
    if (response.ok && result.stored === true && typeof result.reference === "string" && result.reference) {
      if (new URLSearchParams(new FormData(form)).toString() === values) form.reset();
      lastAttempt = undefined;
      showStatus(`Your inquiry was received. Reference ${result.reference}.`, "success");
      return;
    }
    if (response.status === 422 && result.fields) {
      const invalid = fields.filter(field => Object.hasOwn(result.fields, field.name));
      for (const field of invalid) showError(field, result.fields[field.name]);
      invalid[0]?.focus();
    }
    showStatus(typeof result.message === "string" && result.message
      ? result.message
      : "We couldn’t confirm receipt. Please try again or contact Clara Events directly.", "error");
  } catch {
    showStatus("We couldn’t confirm receipt. Please try again or contact Clara Events directly.", "error");
  } finally {
    send.disabled = false;
    send.textContent = "Send Inquiry";
  }
});

form.noValidate = true;
send.disabled = false;
getReadyToken().then(token => {
  if (!token && !status.textContent) showStatus(unavailable, "error");
});
