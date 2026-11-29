const form = document.querySelector("[data-inquiry]");
const fields = [...form.querySelectorAll(".field input, .field textarea")];
const status = form.querySelector(".form-status");
const send = form.querySelector('button[type="submit"]');
const unavailable = "Website submissions are currently closed. Please reach out through the Clara Events Facebook link.";
let lastAttempt;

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
  if (form.dataset.enabled !== "true") {
    showStatus(unavailable, "error");
    return;
  }

  send.disabled = true;
  send.textContent = "Sending…";
  try {
    const body = new URLSearchParams(new FormData(form));
    const values = body.toString();
    if (typeof crypto.randomUUID === "function") {
      if (lastAttempt?.values !== values) lastAttempt = { values, key: crypto.randomUUID() };
      body.set("request_id", lastAttempt.key);
    }
    const response = await fetch(form.action, {
      method: "POST",
      headers: { Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) throw new Error("Unexpected inquiry response");
    const result = await response.json();
    if (response.ok && result.stored === true && typeof result.reference === "string" && result.reference) {
      form.reset();
      lastAttempt = undefined;
      showStatus(`Your inquiry was received. Reference ${result.reference}.`, "success");
      return;
    }
    if (response.status === 422 && result.fields) {
      const invalid = fields.filter(field => Object.hasOwn(result.fields, field.name));
      for (const field of invalid) showError(field, result.fields[field.name]);
      invalid[0]?.focus();
    }
    showStatus(result.message || "Your inquiry could not be sent. Please try again.", "error");
  } catch {
    showStatus("We couldn’t confirm receipt. Please try again or reach out through Facebook.", "error");
  } finally {
    send.disabled = false;
    send.textContent = "Send Inquiry";
  }
});

form.noValidate = true;
send.disabled = false;
