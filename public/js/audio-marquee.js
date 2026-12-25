function initAudioMarquee() {
  if (typeof window.Swiper !== "function") {
    console.warn("[audio-marquee] Swiper chưa được tải.");
    return;
  }

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  document.querySelectorAll(".audio-marquee").forEach((container) => {
    if (container.swiper) return;

    new window.Swiper(container, {
      slidesPerView: "auto",
      spaceBetween: 16,
      loop: true,
      speed: 4500,
      grabCursor: true,
      freeMode: {
        enabled: true,
        momentum: true,
      },
      allowTouchMove: true,
      autoplay: reduced
        ? false
        : {
            delay: 0,
            disableOnInteraction: false,
            pauseOnMouseEnter: true,
          },
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAudioMarquee);
} else {
  initAudioMarquee();
}
