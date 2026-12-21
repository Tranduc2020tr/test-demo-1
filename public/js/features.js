function initFeaturesStack() {
  const list = document.querySelector(".section-features .features-stack-list");
  if (!list) return;

  const wrappers = Array.from(list.querySelectorAll(".feature-stack-wrapper"));
  const cards = wrappers.map((w) => w.querySelector(".feature-stack-card"));
  const counter = document.querySelector(".features-stack-counter");
  const jumpBtns = Array.from(document.querySelectorAll("[data-stack-jump]"));
  const total = String(wrappers.length).padStart(2, "0");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

  let rafId = null;

  function update() {
    rafId = null;
    const rects = wrappers.map((w) => w.getBoundingClientRect());
    let active = 0;

    wrappers.forEach((w, i) => {
      const stickyTop = parseFloat(getComputedStyle(w).top) || 120;
      if (rects[i].top <= stickyTop + 60) active = i;

      if (reduced.matches) {
        cards[i].style.transform = "";
        cards[i].style.filter = "";
        return;
      }

      let depth = 0;
      const h = Math.max(1, rects[i].height * 0.92);
      for (let j = i + 1; j < wrappers.length; j++) {
        const p = clamp(1 - (rects[j].top - rects[i].top) / h, 0, 1);
        depth += p * p * (3 - 2 * p);
      }

      const scale = Math.max(0.84, 1 - depth * 0.055);
      const rotX = Math.min(depth * 3.5, 9);
      const shiftY = -Math.min(depth * 8, 22);
      const bright = Math.max(0.48, 1 - depth * 0.2);

      cards[i].style.transform =
        `translate3d(0, ${shiftY.toFixed(2)}px, 0) scale(${scale.toFixed(4)}) rotateX(${rotX.toFixed(2)}deg)`;
      cards[i].style.filter = `brightness(${bright.toFixed(3)})`;
    });

    if (counter) counter.textContent = `${String(active + 1).padStart(2, "0")} / ${total}`;
    jumpBtns.forEach((btn) => {
      const on = Number(btn.dataset.stackJump) === active;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  const schedule = () => {
    if (rafId === null) rafId = requestAnimationFrame(update);
  };

  jumpBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.stackJump);
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      const stickyTop = parseFloat(getComputedStyle(wrappers[idx]).top) || 120;
      let top = list.getBoundingClientRect().top + window.scrollY - stickyTop;
      for (let j = 0; j < idx; j++) top += wrappers[j].offsetHeight + gap;
      window.scrollTo({ top: Math.max(0, top), behavior: reduced.matches ? "auto" : "smooth" });
    });
  });

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  update();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initFeaturesStack);
} else {
  initFeaturesStack();
}
