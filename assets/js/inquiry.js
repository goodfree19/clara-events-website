const form = document.querySelector("[data-inquiry]");
const fields = [...form.querySelectorAll(".field input, .field textarea")];
const status = form.querySelector(".form-status");
const send = form.querySelector('button[type="submit"]');
const verification = form.querySelector("[data-turnstile]");
const fallback = form.querySelector("[data-inquiry-fallback]");
const unavailable = "The inquiry form is unavailable right now. Try again or contact Clara Events directly.";
const verificationFailed = "Security verification is unavailable right now. Try again or email Clara Events.";
const verificationRequired = "Complete the security verification, then select Send Inquiry again.";
const minimumTokenAge = 2000;
const maximumTokenAge = 119 * 60 * 1000;
let lastAttempt;
let readyToken;
let readinessRequest;
let turnstileLoad;
let challenge;

function showStatus(message, state, { offerContact = false, verificationStatus = false } = {}) {
  status.textContent = message;
  status.dataset.state = state;
  status.toggleAttribute("data-verification-status", verificationStatus);
  fallback.hidden = !offerContact;
}

function showVerificationFailure() {
  if (!send.disabled && (!status.textContent || status.hasAttribute("data-verification-status"))) {
    showStatus(verificationFailed, "error", { offerContact: true, verificationStatus: true });
  }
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
    if (!response.ok || result.available !== true || typeof result.form_token !== "string" || !result.form_token
      || typeof result.turnstile_site_key !== "string" || !result.turnstile_site_key.trim()) {
      return null;
    }
    readyToken = { value: result.form_token, siteKey: result.turnstile_site_key, receivedAt: performance.now() };
    return readyToken;
  }).catch(() => null).finally(() => {
    readinessRequest = undefined;
  });
  return readinessRequest;
}

function loadTurnstile() {
  turnstileLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const callbackName = "claraTurnstileLoaded";
    const timeout = setTimeout(fail, 12000);

    function cleanup() {
      clearTimeout(timeout);
      script.onerror = null;
      delete globalThis[callbackName];
    }

    function fail() {
      cleanup();
      script.remove();
      reject(new Error("Could not load security verification"));
    }

    script.src = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=${callbackName}`;
    script.async = true;
    script.onerror = fail;
    globalThis[callbackName] = () => {
      const provider = globalThis.turnstile;
      if (typeof provider?.render !== "function") return fail();
      cleanup();
      resolve(provider);
    };
    document.head.append(script);
  }).catch(error => {
    turnstileLoad = undefined;
    throw error;
  });
  return turnstileLoad;
}

function verificationSize() {
  return verification.clientWidth < 300 ? "compact" : "flexible";
}

function resizeVerification() {
  if (challenge && !send.disabled && challenge.size !== verificationSize()) {
    prepareVerification(challenge.siteKey).catch(showVerificationFailure);
  }
}

async function prepareVerification(siteKey) {
  const provider = await loadTurnstile();
  verification.hidden = false;
  const size = verificationSize();
  if (challenge?.siteKey === siteKey && challenge.size === size) return challenge;

  if (challenge) {
    const { id } = challenge;
    challenge = undefined;
    provider.remove(id);
  }
  const widget = { provider, siteKey, size };
  challenge = widget;

  function fail() {
    if (challenge !== widget) return;
    widget.token = undefined;
    widget.failed = true;
    showVerificationFailure();
  }

  try {
    widget.id = provider.render(verification, {
      sitekey: siteKey,
      action: "clara-inquiry",
      size,
      "response-field": false,
      callback(token) {
        if (challenge !== widget) return;
        widget.token = token;
        widget.failed = false;
        if (status.hasAttribute("data-verification-status")) showStatus("", "");
      },
      "expired-callback"() {
        widget.token = undefined;
      },
      "timeout-callback": fail,
      "error-callback": fail,
      "unsupported-callback": fail,
    });
    if (!widget.id) throw new Error("Could not render security verification");
    return widget;
  } catch (error) {
    challenge = undefined;
    verification.hidden = true;
    throw error;
  }
}

function resetVerification(widget) {
  widget.token = undefined;
  widget.failed = false;
  try {
    widget.provider.reset(widget.id);
  } catch {
    widget.failed = true;
  }
}

async function postWithToken(body) {
  const token = await getReadyToken();
  if (!token) {
    showStatus(unavailable, "error", { offerContact: true });
    return null;
  }
  const widget = await prepareVerification(token.siteKey).catch(() => null);
  if (!widget) {
    showStatus(verificationFailed, "error", { offerContact: true, verificationStatus: true });
    return null;
  }
  const wait = minimumTokenAge - (performance.now() - token.receivedAt);
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(wait)));
  if (widget.failed) {
    resetVerification(widget);
    showStatus(verificationFailed, "error", { offerContact: true, verificationStatus: true });
    return null;
  }
  if (!widget.token) {
    showStatus(verificationRequired, "error", { verificationStatus: true });
    verification.focus();
    return null;
  }
  body.set("form_token", token.value);
  body.set("turnstile_token", widget.token);
  try {
    return await requestJson({ method: "POST", body });
  } finally {
    resetVerification(widget);
  }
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
    if (!reply) return;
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
    if (result.code === "captcha" && response.status === 422) verification.focus();
    const message = typeof result.message === "string" && result.message
      ? result.message
      : "We couldn’t confirm receipt. Please try again or contact Clara Events directly.";
    showStatus(message, "error", { offerContact: result.code === "captcha" });
  } catch {
    showStatus("We couldn’t confirm receipt. Please try again or contact Clara Events directly.", "error");
  } finally {
    send.disabled = false;
    send.textContent = "Send Inquiry";
    resizeVerification();
  }
});

new ResizeObserver(resizeVerification).observe(verification);

form.noValidate = true;
send.disabled = false;
getReadyToken().then(token => {
  if (token) return prepareVerification(token.siteKey);
  if (!status.textContent) showStatus(unavailable, "error", { offerContact: true });
}).catch(() => {
  showVerificationFailure();
});
