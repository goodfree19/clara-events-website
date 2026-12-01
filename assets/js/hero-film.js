const trigger = document.querySelector("#hero-film-trigger");
const dialog = document.querySelector("#hero-film");
const player = dialog.querySelector(".hero-film__player");
const embed = document.querySelector("#hero-film-embed");
const background = document.querySelector(".hero__video");
const motionToggle = document.querySelector(".hero__motion");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

let wantsMotion = true;

function syncBackground() {
  if (reducedMotion.matches) {
    background.hidden = true;
    motionToggle.hidden = true;
  }

  if (reducedMotion.matches || !wantsMotion || dialog.open) {
    background.pause();
    return;
  }

  if (background.error) return;

  if (!background.getAttribute("src")) {
    background.src = background.dataset.src;
  }
  motionToggle.hidden = false;
  background.play().catch(() => {
    // The static banner remains visible when autoplay is blocked.
    updateMotionLabel();
  });
}

function updateMotionLabel() {
  motionToggle.textContent = background.paused ? "Play background video" : "Pause background video";
}

background.addEventListener("playing", () => {
  if (!reducedMotion.matches && wantsMotion && !dialog.open) {
    background.hidden = false;
    updateMotionLabel();
  }
});
background.addEventListener("pause", updateMotionLabel);
background.addEventListener("error", () => {
  background.hidden = true;
  motionToggle.hidden = true;
});
motionToggle.addEventListener("click", () => {
  wantsMotion = background.paused;
  syncBackground();
});
reducedMotion.addEventListener("change", syncBackground);
syncBackground();

if (typeof dialog.showModal === "function") {
  trigger.setAttribute("aria-haspopup", "dialog");

  trigger.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    dialog.showModal();
    syncBackground();
    player.append(embed.content.cloneNode(true));
  });

  dialog.addEventListener("close", () => {
    player.replaceChildren();
    syncBackground();
    trigger.focus();
  });
}
