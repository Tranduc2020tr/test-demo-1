/**
 * Trending Section Product Slider (Swiper 11)
 * - Enables mouse drag, touch swipe, momentum scrolling, keyboard, and arrow navigation.
 * - Connects directly to existing .slider-controls buttons inside .trending-section.
 */
function initTrendingSlider() {
  
  const sections = document.querySelectorAll(".trending-section");
  if (!sections.length) return;

  sections.forEach(function (section) {
    const container = section.querySelector(".trending-swiper");
    const prevBtn = section.querySelector(
      '.slider-controls button[aria-label="Scroll left"]'
    );
    const nextBtn = section.querySelector(
      '.slider-controls button[aria-label="Scroll right"]'
    );

    if (!container || container.swiper) return;

    function syncButtons(swiper) {
      if (prevBtn) {
        prevBtn.disabled = Boolean(swiper.isLocked || swiper.isBeginning);
      }
      if (nextBtn) {
        nextBtn.disabled = Boolean(swiper.isLocked || swiper.isEnd);
      }
    }

    new window.Swiper(container, {
      slidesPerView: 2,
      spaceBetween: 16,
      slidesOffsetBefore: 24,
      slidesOffsetAfter: 24,
      grabCursor: true,
      speed: 450,
      resistanceRatio: 0.65,
      watchOverflow: true,
      freeMode: {
        enabled: true,
        sticky: true,
        momentum: true,
        momentumRatio: 0.7,
      },
      keyboard: {
        enabled: true,
        onlyInViewport: true,
      },
      navigation:
        prevBtn && nextBtn
          ? {
              prevEl: prevBtn,
              nextEl: nextBtn,
            }
          : undefined,
      breakpoints: {
        768: {
          slidesPerView: 4,
          spaceBetween: 16,
          slidesOffsetBefore: 0,
          slidesOffsetAfter: 0,
        },
      },
      on: {
        init: syncButtons,
        slideChange: syncButtons,
        progress: syncButtons,
        reachBeginning: syncButtons,
        reachEnd: syncButtons,
        fromEdge: syncButtons,
        resize: syncButtons,
        lock: syncButtons,
        unlock: syncButtons,
      },
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initTrendingSlider);
} else {
  initTrendingSlider();
}
