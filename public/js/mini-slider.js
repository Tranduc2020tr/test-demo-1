function initMiniSlider() {
  if (typeof window.Swiper !== "function") {
    console.warn("[mini-slider] Swiper chưa được tải.");
    return;
  }

  document.querySelectorAll(".mini-slider").forEach((slider) => {
    const container = slider.querySelector(".mini-slider-swiper");
    if (!container || container.swiper) return;

    const dots = Array.from(slider.querySelectorAll(".mini-slider-dots button"));
    const prevBtn = slider.querySelector(".mini-slider-prev");
    const nextBtn = slider.querySelector(".mini-slider-next");

    function syncDots(swiper) {
      dots.forEach((dot, idx) => {
        const active = idx === swiper.realIndex;
        dot.classList.toggle("active", active);
        dot.setAttribute("aria-current", active ? "true" : "false");
      });
    }

    const swiper = new window.Swiper(container, {
      slidesPerView: 1,
      spaceBetween: 12,
      loop: true,
      grabCursor: true,
      speed: 450,
      autoplay: {
        delay: 4500,
        pauseOnMouseEnter: true,
        disableOnInteraction: false,
      },
      navigation:
        prevBtn && nextBtn
          ? {
              prevEl: prevBtn,
              nextEl: nextBtn,
            }
          : undefined,
      on: {
        init: syncDots,
        slideChange: syncDots,
      },
    });

    dots.forEach((dot, idx) => {
      dot.addEventListener("click", () => {
        swiper.slideToLoop(idx);
      });
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initMiniSlider);
} else {
  initMiniSlider();
}
