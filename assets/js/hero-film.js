const background = document.querySelector(".hero__video");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const introDurationMs = 4500;

if (!reducedMotion.matches) {
  background.addEventListener("playing", () => {
    if (reducedMotion.matches) return;
    background.hidden = false;
    window.setTimeout(() => background.pause(), introDurationMs);
  }, { once: true });

  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) {
      background.pause();
      background.hidden = true;
    }
  });

  background.addEventListener("error", () => {
    background.hidden = true;
  });

  background.src = background.dataset.src;
  background.play().catch(() => {});
}
