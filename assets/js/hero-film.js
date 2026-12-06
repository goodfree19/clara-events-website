const background = document.querySelector(".hero__video");
const toggle = document.querySelector(".hero-playback__toggle");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function updateLabel() {
  toggle.textContent = background.paused ? "Play banner video" : "Pause banner video";
}

function playVideo() {
  if (!background.hasAttribute("src")) background.src = background.dataset.src;
  background.play().catch(updateLabel);
}

function updateMotionPreference() {
  toggle.hidden = reducedMotion.matches || Boolean(background.error);
  if (reducedMotion.matches) {
    background.pause();
    background.hidden = true;
  }
}

background.addEventListener("playing", () => {
  if (!reducedMotion.matches) background.hidden = false;
  updateLabel();
});
background.addEventListener("pause", updateLabel);
background.addEventListener("error", () => {
  background.hidden = true;
  toggle.hidden = true;
});
toggle.addEventListener("click", () => {
  if (background.paused) playVideo();
  else background.pause();
});
reducedMotion.addEventListener("change", updateMotionPreference);
updateMotionPreference();
if (!reducedMotion.matches) playVideo();
