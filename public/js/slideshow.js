/**
 * Liquid Wave Slideshow • Text Ripple • WebGL 1, không phụ thuộc thư viện.
 * Nạp slideshow-webgl.css sau CSS gốc. Dùng initSlideshow(stage).destroy()
 * trước khi gỡ slideshow khỏi DOM trong SPA. Gọi init nhiều lần vẫn an toàn.
 */
function initSlideshow(stage = document.querySelector(".slideshow")) {
  if (!stage) return;
  if (stage.liquidWave) return stage.liquidWave;
  const slides = Array.from(stage.querySelectorAll(".slideshow-slides > .slide"), el => ({
    el, img: el.querySelector(".slide-bg"), text: el.querySelector(".slide-content"),
    anim: null, tex: null, src: "", pending: null, stamp: 0, bytes: 0,
    crop: new Float32Array([1, 1, 0, 0]),
  }));
  const count = slides.length;
  if (count < 2) return;
  const canvas = stage.querySelector(".slideshow-wave-canvas");
  const poster = stage.querySelector(".slideshow-base-img");
  const counter = stage.querySelector(".slide-counter");
  const previous = stage.querySelector('[aria-label="Previous"]');
  const next = stage.querySelector('[aria-label="Next"]');
  const pause = stage.querySelector('[aria-label="Pause"],[aria-label="Play"]');
  const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const cfg = {
    waveDurationRef: 1900, cooldown: 350, textIn: 480, textOut: 240,
    autoplayDelay: Math.max(0, Number(stage.dataset.autoplaySpeed) || 6000),
    maxDpr: 1.5, maxSide: 2560, maxPixels: 2560 * 1440,
    texturePixels: 2560 * 1440, cacheBytes: 36 * 1024 * 1024,
    minQuality: 0.6, bottomFade: { height: 0.65, strength: 0.75 },
  };
  const MAX = 6;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const waves = [];
  const cache = new Set();
  const programs = [];
  const INK_UNIT = MAX + 1;
  const bound = Array(MAX + 2).fill(null);
  const geometry = new Float32Array(MAX * 4);
  const amplitudes = new Float32Array(MAX * 4);
  const crops = new Float32Array((MAX + 1) * 4);
  const cleanup = [];
  let width = stage.clientWidth, height = stage.clientHeight;
  let fullW = 1, fullH = 1, maxSide = cfg.maxSide, maxWaves = MAX;
  let current = 0, target = 0, active = -1, lastOrigin;
  let paused = stage.dataset.autoplay === "false", inView = true;
  let disposed = false, generation = 0, mode = "dom", pending = null;
  let gl, buffer, program, activeUnit = 0, stamp = 0, bytes = 0;
  let raf = 0, timer = 0, idle = 0, dirty = true, bindingsDirty = true;
  let lastFrame = 0, lastInput = -Infinity, slow = 0, fast = 0, quality = 1;
  const visible = () => !disposed && inView && !document.hidden && width > 0 && height > 0;
  const srcOf = s => s.img?.currentSrc || s.img?.src || "";
  const index = i => (i + count) % count;
  function listen(node, type, fn, options) {
    if (!node) return;
    node.addEventListener(type, fn, options);
    cleanup.push(() => node.removeEventListener(type, fn, options));
  }

  // Một tam giác phủ khung. UV gốc trên trái, khớp với ảnh và tọa độ DOM.
  const vertex = `
    attribute vec2 position;
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      varying highp vec2 uv;
    #else
      varying mediump vec2 uv;
    #endif
    void main() {
      gl_Position = vec4(position, 0.0, 1.0);
      uv = position * vec2(0.5, -0.5) + 0.5;
    }`;

  // Chữ đi cùng mặt sóng ngay trong fragment shader. Mỗi ảnh được cấp
  // một hàng trong atlas. Alpha đã nhân sẵn vào màu của chữ và bóng.
  function typeShader(n) {
    let deflect = "", layers = "";
    for (let i = 0; i < n; ++i) {
      deflect += `
        if (x${i} > -3.45 && x${i} < 1.20) {
          vec2 dir = v${i} / max(d${i}, 0.015625);
          float z = x${i} + 0.18;
          float env = b[${i}].y * min(1.0, 1.20 / a[${i}].w) * exp(-0.55 * z * z) * (1.0 - smoothstep(0.52, 1.20, x${i}));
          // Gợn dài theo pháp tuyến. Giảm độ dốc khi sóng đi dọc thân chữ.
          float curl = cos(3.05 * z);
          float lift = 0.78 + 0.22 * abs(dir.x);
          shift += env * vec2(0.26 * sin(3.05 * z) * dir.x, -lift * curl);
          shine += env * max(curl, 0.0);
        }`;
      layers = `
        if (remain > 0.0 && x${i} < 0.24) {
          float cover = 1.0 - smoothstep(-0.28, 0.24, x${i});
          ink += readInk(st, b[${i}].w) * (remain * cover);
          remain *= 1.0 - cover;
        }` + layers;
    }
    return `
      uniform sampler2D glyphs;
      uniform vec4 box;   // x,y và nghịch đảo kích thước vùng chữ, theo px CSS
      uniform vec4 type;  // hàng nền, chiều cao hàng UV, độ nâng px, mép trên mô tả
      vec4 readInk(vec2 st, float row) {
        return texture2D(glyphs, vec2(st.x, row + st.y * type.y));
      }
      vec3 rippleType(vec3 scene, vec2 p, ${Array.from({length:n}, (_,i) =>
          `vec2 v${i}, float d${i}, float x${i}`).join(", ")}) {
        vec2 st = (p * 64.0 - box.xy) * box.zw;
        if (type.z <= 0.0 || any(greaterThan(abs(st - 0.5), vec2(0.5)))) return scene;
        vec2 shift = vec2(0.0);
        float shine = 0.0;
        ${deflect}
        // Chặn biến dạng quá mạnh khi nhiều vòng cắt nhau.
        float body = smoothstep(type.w - 18.0, type.w + 6.0, p.y * 64.0);
        shift *= type.z * mix(1.0, 0.44, body) * inversesqrt(1.0 + 0.48 * dot(shift, shift));
        st -= shift * box.zw;
        if (any(greaterThan(abs(st - 0.5), vec2(0.495)))) return scene;
        vec4 ink = vec4(0.0);
        float remain = 1.0;
        ${layers}
        if (remain > 0.0) ink += remain * readInk(st, type.x);
        vec3 lit = ink.rgb * mix(vec3(1.0), vec3(0.62, 0.96, 1.0), min(shine, 1.0));
        return scene * (1.0 - ink.a) + lit;
      }`;
  }

  // WebGL 1 cần chỉ số sampler hằng. Sinh mã một lần khi khởi tạo.
  // Mỗi wave có một x dùng chung cho biên, khúc xạ, đỉnh sáng và lòng tối.
  function fragment(n) {
    let samplers = "", distances = "", field = "", composite = "";
    for (let i = 0; i < n; ++i) {
      const j = i + 1;
      samplers += `uniform sampler2D tex${j};\n`;
      distances += `
        vec2 v${i} = p - a[${i}].xy;
        float d${i} = length(v${i});
        float x${i} = (d${i} - a[${i}].z) * a[${i}].w + 0.3;
        nearest = min(nearest, x${i});`;
      field += `accumulate(v${i}, d${i}, x${i}, b[${i}].xy);\n`;
      // Trộn từ mới đến cũ. Khi pixel đã kín, không đọc thêm ảnh bên dưới.
      composite = `
        if (left > 0.0 && x${i} < 0.3) {
          float opacity = 1.0 - smoothstep(-0.3, 0.3, x${i});
          vec2 q = uv + v${i} * b[${i}].z * size.zw;
          vec3 c = sampleSlide(tex${j}, crop[${j}], q - offset);
          if (splitRGB) {
            c.r = sampleSlide(tex${j}, crop[${j}], q - offset * 1.06).r;
            c.b = sampleSlide(tex${j}, crop[${j}], q - offset * 0.94).b;
          }
          color += (left * opacity) * min(c * shade + light, vec3(1.0));
          left *= 1.0 - opacity;
        }` + composite;
    }
    const fade = cfg.bottomFade;
    const common = `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
      #else
        precision mediump float;
      #endif
      varying vec2 uv;
      uniform sampler2D tex0;
      uniform vec4 crop[${n + 1}];
      vec3 sampleSlide(sampler2D source, vec4 rect, vec2 at) {
        at = clamp(at, 0.0, 1.0);
        float fade = 1.0 - max(at.y - ${(1 - fade.height).toFixed(6)}, 0.0)
                           * ${(fade.strength / fade.height).toFixed(6)};
        return texture2D(source, at * rect.xy + rect.zw).rgb * fade;
      }
      vec4 base() { return vec4(sampleSlide(tex0, crop[0], uv), 1.0); }
    `;
    if (!n) return common + "void main() { gl_FragColor = base(); }";
    return common + `
      ${samplers}
      uniform vec4 size;
      uniform vec4 a[${n}], b[${n}];
      vec2 offset = vec2(0.0);
      float crest = 0.0, trough = 0.0, overlap = 0.0;

      void accumulate(vec2 delta, float d, float x, vec2 strength) {
        if (abs(x) >= 1.5) return;
        float windowing = 1.0 - smoothstep(1.0, 1.5, abs(x));
        float xx = x * x;
        float k = exp(-2.2 * xx) * windowing * strength.y;
        overlap += crest * k;
        crest += k;
        trough += exp(-2.0 * (x + 0.9) * (x + 0.9)) * windowing * strength.y;
        offset += delta * ((-2.56 * x * exp(-1.2 * xx) * windowing * strength.x)
                            / max(d, 0.015625));
      }
      ${typeShader(n)}
      vec3 renderImage(float nearest, ${Array.from({length:n}, (_,i) =>
          `vec2 v${i}, float d${i}, float x${i}`).join(", ")}) {
        if (nearest >= 0.3) return base().rgb;
        ${n === 1 ? `
          if (x0 <= -1.5) {
            vec2 q = uv + v0 * b[0].z * size.zw;
            return sampleSlide(tex1, crop[1], q);
          }` : ""}
        ${field}
        bool splitRGB = dot(offset, offset) >= 0.25;
        offset *= size.zw * 0.015625;
        float shade = 1.0 - min(trough, 1.0) * 0.30;
        vec3 light = vec3(0.82, 0.93, 1.0) * (min(crest, 1.0) * 0.12)
                   + vec3(0.22, 0.74, 0.97) * (overlap * 0.35);
        vec3 color = vec3(0.0);
        float left = 1.0;
        ${composite}
        if (left > 0.0) color += left * base().rgb;
        return color;
      }
      void main() {
        vec2 p = uv * size.xy;
        float nearest = 2.0;
        ${distances}
        vec3 scene = renderImage(nearest, ${Array.from({length:n}, (_,i) =>
          `v${i}, d${i}, x${i}`).join(", ")});
        gl_FragColor = vec4(rippleType(scene, p, ${Array.from({length:n}, (_,i) =>
          `v${i}, d${i}, x${i}`).join(", ")}), 1.0);
      }`;
  }

  function link(n) {
    const id = gl.createProgram();
    for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, type === gl.VERTEX_SHADER ? vertex : fragment(n));
      gl.compileShader(sh);
      gl.attachShader(id, sh);
      gl.deleteShader(sh);
    }
    gl.bindAttribLocation(id, 0, "position");
    gl.linkProgram(id);
    return { id, n };
  }

  async function createGL(token) {
    gl = canvas.getContext("webgl", {
      alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false,
    });
    if (!gl) throw Error("WebGL unavailable");
    maxSide = Math.min(cfg.maxSide, gl.getParameter(gl.MAX_TEXTURE_SIZE),
                       gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    // Dự phòng cả các driver tính mỗi sampler là một vector uniform.
    maxWaves = Math.min(MAX, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) - 2,
                        Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 6) / 4));
    if (maxWaves < 1) throw Error("Insufficient WebGL limits");
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    const sizes = new Set([0, 1, Math.min(3, maxWaves), maxWaves]);
    for (const n of sizes) programs.push(link(n));
    // Giữ poster và nút điều hướng hoạt động trong lúc driver biên dịch.
    if (parallel) {
      while (programs.some(pr => !gl.getProgramParameter(pr.id, parallel.COMPLETION_STATUS_KHR))) {
        await new Promise(resolve => setTimeout(resolve, 16));
        if (token !== generation || gl.isContextLost()) return;
      }
    }
    for (const pr of programs) {
      if (!gl.getProgramParameter(pr.id, gl.LINK_STATUS)) {
        throw Error(gl.getProgramInfoLog(pr.id) || "Cannot link WebGL program");
      }
      const loc = name => gl.getUniformLocation(pr.id, name);
      gl.useProgram(pr.id);
      for (let i = 0; i <= pr.n; ++i) gl.uniform1i(loc("tex" + i), i);
      pr.crop = loc("crop[0]");
      pr.size = loc("size");
      if (pr.n) {
        gl.uniform1i(loc("glyphs"), INK_UNIT);
        pr.box = loc("box");
        pr.type = loc("type");
      }
      pr.a = loc("a[0]");
      pr.b = loc("b[0]");
      pr.rects = crops.subarray(0, (pr.n + 1) * 4);
      pr.geometry = geometry.subarray(0, pr.n * 4);
      pr.amplitudes = amplitudes.subarray(0, pr.n * 4);
    }
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    gl.activeTexture(gl.TEXTURE0);
    activeUnit = 0;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  function bind(unit, texture) {
    if (bound[unit] === texture) return;
    if (activeUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      activeUnit = unit;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    bound[unit] = texture;
  }

  function resizeBuffer() {
    const q = waves.length ? quality : 1;
    const w = Math.max(1, Math.round(fullW * q));
    const h = Math.max(1, Math.round(fullH * q));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
  }

  function draw() {
    const n = waves.length;
    // Không tạo mảng hay đọc layout trong vòng lặp vẽ.
    if (dirty) {
      resizeBuffer();
      dirty = false;
    }
    if (bindingsDirty) {
      let k = 0;
      while (programs[k].n < n) ++k;
      const pr = programs[k];
      if (program !== pr) {
        program = pr;
        gl.useProgram(pr.id);
      }
      for (let i = 0; i <= pr.n; ++i) {
        const s = slides[i && i <= n ? waves[i - 1].slide : current];
        bind(i, s.tex);
        crops.set(s.crop, 4 * i);
      }
      gl.uniform4fv(pr.crop, pr.rects);
      if (n) {
        gl.uniform4f(pr.size, width / 64, height / 64, 64 / width, 64 / height);
        bind(INK_UNIT, atlas?.texture || slides[current].tex);
        if (atlas) {
          gl.uniform4f(pr.box, atlas.x, atlas.y, 1 / atlas.w, 1 / atlas.h);
          gl.uniform4f(pr.type, slides[current].row, atlas.step, atlas.lift * textPower, atlas.bodyY);
        } else gl.uniform4f(pr.type, 0, 0, 0, 0);
      }
      // Sóng trống luôn ở ngoài khung, x >= 1.5.
      for (let j = n; j < pr.n; ++j) {
        geometry[j * 4 + 2] = -2;
        geometry[j * 4 + 3] = 1;
      }
      bindingsDirty = false;
    }
    if (n) {
      gl.uniform4fv(program.a, program.geometry);
      gl.uniform4fv(program.b, program.amplitudes);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    useInk(!!n && !!atlas);
  }

  // Texture theo ảnh gốc. Khi resize chỉ cập nhật vùng lấy mẫu object-fit: cover.
  function axis(token, free) {
    if (token?.endsWith("%")) return free * parseFloat(token) / 100;
    if (token?.endsWith("px")) return parseFloat(token);
    if (token === "left" || token === "top") return 0;
    if (token === "right" || token === "bottom") return free;
    return free * 0.5;
  }

  function updateCrop(s) {
    const scale = Math.max(width / s.w, height / s.h);
    const w = s.w * scale, h = s.h * scale;
    const [x, y] = getComputedStyle(s.img).objectPosition.trim().split(/\s+/);
    s.crop[0] = width / w;
    s.crop[1] = height / h;
    s.crop[2] = -axis(x, width - w) / w;
    s.crop[3] = -axis(y, height - h) / h;
    bindingsDirty = true;
  }

  function removeTexture(s) {
    for (let i = 0; i < bound.length; ++i) {
      if (bound[i] === s.tex) bound[i] = null;
    }
    gl.deleteTexture(s.tex);
    bytes -= s.bytes;
    s.tex = null;
    cache.delete(s);
  }

  function pinned(s) {
    return s === slides[current] || s === slides[target] || s === pending?.slide ||
           waves.some(w => slides[w.slide] === s);
  }

  function trim(extra = 0, keep = null) {
    while (cache.size + (extra ? 1 : 0) > 4 || bytes + extra > cfg.cacheBytes) {
      let oldest;
      for (const s of cache) {
        if (s !== keep && !pinned(s) && (!oldest || s.stamp < oldest.stamp)) oldest = s;
      }
      if (!oldest) break; // Các ảnh thật sự đang giao thoa được giữ đến khi sóng qua.
      removeTexture(oldest);
    }
  }

  async function load(s, token) {
    const src = srcOf(s);
    if (!src) throw Error("Missing slide image");
    let img = s.img;
    // Dùng lại DOM image đã giải mã. Chỉ yêu cầu bản CORS nếu thực sự cần.
    const url = new URL(src, document.baseURI);
    if (url.origin !== location.origin && /^https?:$/.test(url.protocol) && !img.crossOrigin) {
      img = new Image();
      img.crossOrigin = "anonymous";
      img.src = src;
    }
    if (img.loading === "lazy") img.loading = "eager";
    if (img.decode) await img.decode();
    else if (!img.complete) await new Promise((resolve, reject) => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", reject, { once: true });
    });
    if (token !== generation || disposed) return;
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw Error("Invalid slide image");
    const scale = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(cfg.texturePixels / (w * h)));
    const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
    let source = img;
    if (scale < 1) {
      source = document.createElement("canvas");
      source.width = tw;
      source.height = th;
      const ctx = source.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, tw, th);
    }
    const cost = tw * th * 4;
    if (s.tex) removeTexture(s);
    trim(cost);
    const tex = gl.createTexture();
    if (!tex) throw Error("Cannot allocate texture");
    bind(0, tex);
    bindingsDirty = true;
    const type = gl.TEXTURE_2D;
    gl.texParameteri(type, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(type, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    try {
      gl.texImage2D(type, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      if (gl.getError() !== gl.NO_ERROR) throw Error("Texture upload failed");
    } catch (err) {
      gl.deleteTexture(tex);
      bound[0] = null;
      throw err;
    } finally {
      if (source !== img) source.width = source.height = 1;
    }
    s.w = w;
    s.h = h;
    s.tex = tex;
    s.src = src;
    s.stamp = ++stamp;
    s.bytes = cost;
    bytes += cost;
    cache.add(s);
    if (width && height) updateCrop(s);
  }

  function prepare(s) {
    if (!s.pending) {
      const token = generation;
      s.pending = load(s, token).finally(() => {
        if (token === generation) s.pending = null;
      });
    }
    return s.pending;
  }

  function cancelWarmup() {
    if (idle) {
      if (window.requestIdleCallback) window.cancelIdleCallback(idle);
      else clearTimeout(idle);
      idle = 0;
    }
  }

  function warmup() {
    cancelWarmup();
    if (!visible() || mode !== "gl" || pending || waves.length) return;
    const token = generation;
    const neighbors = [slides[index(current + 1)]];
    if (count > 2) neighbors.push(slides[index(current - 1)]);
    if (count === 4) neighbors.push(slides[index(current + 2)]);
    function step() {
      idle = 0;
      if (!visible() || token !== generation || pending || waves.length) return;
      const s = neighbors.shift();
      if (!s) return;
      if (s.tex || s.failed) return step();
      // Không đẩy slide kế bên ra khỏi cache để tải trước một ảnh xa hơn.
      if (s !== slides[index(current + 1)] &&
          bytes + 4 * Math.min(cfg.texturePixels, s.img?.naturalWidth * s.img?.naturalHeight) >
          cfg.cacheBytes) return;
      prepare(s).catch(() => {
        if (token === generation) s.failed = true;
      }).then(() => {
        if (neighbors.length && token === generation && !pending && !waves.length) queue();
      });
    }
    function queue() {
      idle = window.requestIdleCallback ? window.requestIdleCallback(step, { timeout: 600 }) :
             setTimeout(step, 48);
    }
    queue();
  }

  // Tọa độ lưu theo tỉ lệ để đổi hướng màn hình giữa một đợt sóng.
  function layoutWave(w) {
    w.x = w.u * width;
    w.y = w.v * height;
    w.travel = Math.ceil(Math.hypot(Math.max(w.x, width - w.x),
                                   Math.max(w.y, height - w.y))) + 170;
  }

  function measure() {
    if (!width || !height) return;
    const scale = Math.min(window.devicePixelRatio || 1, cfg.maxDpr,
      maxSide / Math.max(width, height), Math.sqrt(cfg.maxPixels / (width * height)));
    fullW = Math.max(1, Math.round(width * scale));
    fullH = Math.max(1, Math.round(height * scale));
    for (const s of cache) updateCrop(s);
    for (const w of waves) layoutWave(w);
    dirty = bindingsDirty = true;
  }

  function randomOrigin() {
    let x, y;
    for (let i = 0; i < 9; ++i) {
      x = Math.round(width * (0.14 + 0.72 * Math.random()));
      y = Math.round(height * (0.18 + 0.64 * Math.random()));
      if (!lastOrigin || Math.hypot(x - lastOrigin.x, y - lastOrigin.y) >=
          0.28 * Math.min(width, height)) break;
    }
    return { x, y };
  }

  function spawn(to, origin) {
    const o = origin || randomOrigin();
    lastOrigin = o;
    const w = { u: o.x / width, v: o.y / height, slide: to, start: 0 };
    layoutWave(w);
    const speed = Math.max(0.18, Math.hypot(width, height) * 0.72 / cfg.waveDurationRef);
    w.duration = Math.max(650, Math.round(w.travel / speed));
    if (!waves.length) {
      lastFrame = slow = fast = 0;
      if (quality < 1) dirty = true;
    }
    waves.push(w);
    clearTimeout(introTimer);
    prepareInk();
    w.start = performance.now();
    bindingsDirty = true;
    scheduleText(w);
    requestDraw();
  }

  // Cùng quỹ đạo và độ nảy như bản gốc. Chia tọa độ cho 64 để length()
  // không tràn số trên thiết bị chỉ có mediump trong fragment shader.
  function simulate(w, now, i) {
    const t = clamp((now - w.start) / w.duration, 0, 1);
    const front = (1 - (1 - t) ** 1.35) * w.travel;
    const rise = t < 0.08 ? Math.sin(t * Math.PI / 0.16) : 1;
    const swell = rise * (1 - t ** 1.9 * 0.36);
    const drop = Math.min(1, t / 0.32);
    const settle = drop < 1 ? 1 + 0.1 * Math.cos(drop * Math.PI * 1.5) *
      (1 - drop) ** 1.5 * rise : 1;
    geometry[i] = w.x / 64;
    geometry[i + 1] = w.y / 64;
    geometry[i + 2] = front / 64;
    geometry[i + 3] = 64 / (92 * Math.min(1, 0.45 + t * 1.35));
    amplitudes[i] = Math.min(64, 18 + front * 0.035) * Math.min(1, front / 120) * swell;
    amplitudes[i + 1] = swell;
    amplitudes[i + 2] = 1 / settle - 1;
    amplitudes[i + 3] = slides[w.slide].row || 0;
  }

  function adapt(dt) {
    if (dt <= 0 || dt > 200) return;
    slow = Math.max(0, slow + (dt > 24 ? 1 : -0.5));
    fast = dt < 19 ? fast + 1 : 0;
    if (slow < 7 && fast < 60) return;
    const q = slow >= 7 ? Math.max(cfg.minQuality, quality * 0.82) : Math.min(1, quality + 0.08);
    if (q !== quality) dirty = true;
    quality = q;
    slow = fast = 0;
  }

  function requestDraw() {
    if (!raf && mode === "gl" && visible()) raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (mode !== "gl" || !visible()) return;
    // Nếu một sóng trẻ hơn về đích trước, bỏ luôn các lớp cũ nằm dưới nó.
    for (let i = waves.length - 1; i >= 0; --i) {
      const w = waves[i];
      if (now - w.start < w.duration) continue;
      current = w.slide;
      waves.splice(0, i + 1);
      bindingsDirty = true;
      canvas.setAttribute("aria-label", slides[current].img.alt);
      if (!waves.length) {
        if (quality < 1) dirty = true;
        trim();
        warmup();
        autoplay();
      }
      break;
    }
    if (waves.length && lastFrame) adapt(now - lastFrame);
    lastFrame = now;
    for (let i = 0; i < waves.length; ++i) simulate(waves[i], now, 4 * i);
    draw();
    if (waves.length) requestDraw();
    stage.liquidWave.onFrame?.(now, waves.length, canvas.width, canvas.height);
  }

  // Chỉ đo lại sau thay đổi kích thước, font, nội dung hoặc nhóm slide.
  // Chữ DOM vẫn đọc được, giữ vùng bấm, trở lại nét gốc khi sóng dừng.
  const textPower = clamp(Number(stage.dataset.textWave ?? 1) || 0, 0, 1.5);
  let atlas = null, typeDirty = true, typeActive = false, introTimer = 0;

  function useInk(enabled) {
    if (typeActive === enabled) return;
    typeActive = enabled;
    stage.classList.toggle("slideshow--ink", enabled);
  }

  function discardAtlas() {
    if (atlas && gl && !gl.isContextLost()) gl.deleteTexture(atlas.texture);
    bound[INK_UNIT] = null;
    atlas = null;
    typeDirty = bindingsDirty = true;
  }

  function getGradientColors(el) {
    const cs = getComputedStyle(el);
    return [
      cs.getPropertyValue("--aurora-left-from").trim() || "#ff3900",
      cs.getPropertyValue("--aurora-right-from").trim() || "#ffd024",
      cs.getPropertyValue("--aurora-left-to").trim() || "#ffaa00",
      cs.getPropertyValue("--aurora-right-to").trim() || "#cb5f34",
    ];
  }

  function measureLines(node, sr, sx, sy) {
    if (!document.createTreeWalker) return [];
    const range = document.createRange();
    const lines = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let data;
    while ((data = walker.nextNode())) {
      const parent = data.parentElement;
      if (!parent || !data.data.trim()) continue;
      const cs = getComputedStyle(parent);
      const font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
      const color = cs.color;
      const size = parseFloat(cs.fontSize);
      const gradEl = parent.closest(".text-gradient");
      const gradient = gradEl ? getGradientColors(gradEl) : null;
      const gradKey = gradient ? gradient.join("|") : "";
      const letterSpacing = cs.letterSpacing && cs.letterSpacing !== "normal" ? cs.letterSpacing : "";
      for (const part of data.data.matchAll(/\S+/gu)) {
        range.setStart(data, part.index);
        range.setEnd(data, part.index + part[0].length);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const x = (r.left - sr.left) * sx;
        const y = (r.top - sr.top + r.height / 2) * sy;
        const line = lines[lines.length - 1];
        if (
          line &&
          Math.abs(line.y - y) < Math.max(2, line.h * 0.25) &&
          line.font === font &&
          line.color === color &&
          line.gradKey === gradKey &&
          line.letterSpacing === letterSpacing
        ) {
          line.text += " " + part[0];
          line.w = x + r.width * sx - line.x;
        } else {
          lines.push({
            x, y, w: r.width * sx, h: r.height * sy,
            font, color, size, text: part[0],
            gradient, gradKey, letterSpacing,
          });
        }
      }
    }
    return lines;
  }

  function buildAtlas() {
    if (!textPower || !width || !height || !document.createRange) return null;
    const sr = stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return null;
    const sx = width / sr.width, sy = height / sr.height;
    const items = [slides[current]];
    for (const w of waves) if (!items.includes(slides[w.slide])) items.push(slides[w.slide]);
    for (let i = 1; i < count && items.length < MAX + 1; ++i) {
      const s = slides[index(target + i)];
      if (!items.includes(s)) items.push(s);
    }
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity, heading = 0, bodyY = height;
    const rows = [];
    for (const s of items) {
      const lines = [];
      const targets = s.text?.querySelectorAll(".slide-title, .slide-desc");
      const nodes = targets && targets.length ? targets : (s.text?.querySelectorAll(":scope > h2, :scope > p") || []);
      for (const node of nodes) {
        const block = measureLines(node, sr, sx, sy);
        if (!block.length && node.textContent.trim()) return null;
        if ((node.tagName === "P" || node.classList.contains("slide-desc")) && block.length) {
          bodyY = Math.min(bodyY, block[0].y - block[0].h * 0.5);
        }
        lines.push(...block);
      }
      if (!lines.length) return null;
      for (const line of lines) {
        heading = Math.max(heading, line.size);
        x1 = Math.min(x1, line.x);
        x2 = Math.max(x2, line.x + line.w);
        y1 = Math.min(y1, line.y - line.h / 2);
        y2 = Math.max(y2, line.y + line.h / 2);
      }
      rows.push(lines);
    }
    const x = Math.floor(x1) - 36, y = Math.floor(y1) - 58;
    const w = Math.ceil(x2) + 36 - x, h = Math.ceil(y2) + 58 - y;
    const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1), maxSide / w,
      Math.floor(maxSide / rows.length) / h, Math.sqrt(2100000 / (w * h * rows.length)));
    if (scale < 0.5) return null;
    const sheet = document.createElement("canvas");
    sheet.width = Math.floor(w * scale);
    const rowHeight = Math.floor(h * scale);
    sheet.height = rowHeight * rows.length;
    const ctx = sheet.getContext("2d");
    if (!ctx) return null;
    const dx = sheet.width / w, dy = rowHeight / h;
    for (let i = 0; i < rows.length; ++i) {
      ctx.setTransform(dx, 0, 0, dy, -x * dx, i * rowHeight - y * dy);
      ctx.textBaseline = "alphabetic";
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowOffsetY = 2 * dy;
      for (const row of rows[i]) {
        ctx.font = row.font;
        if ("letterSpacing" in ctx) ctx.letterSpacing = row.letterSpacing || "0px";
        ctx.shadowBlur = (row.size > 28 ? 12 : 8) * dy;
        const m = ctx.measureText(row.text);
        const offset = Number.isFinite(m.fontBoundingBoxAscent) ?
          (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 : row.size * 0.34;
        ctx.save();
        ctx.translate(row.x, row.y + offset);
        ctx.scale(row.w / Math.max(1, m.width), 1);
        if (row.gradient) {
          const g = ctx.createLinearGradient(0, 0, Math.max(1, m.width), 0);
          g.addColorStop(0, row.gradient[0]);
          g.addColorStop(0.35, row.gradient[1]);
          g.addColorStop(0.7, row.gradient[2]);
          g.addColorStop(1, row.gradient[3]);
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle = row.color;
        }
        ctx.fillText(row.text, 0, 0);
        ctx.restore();
      }
    }
    const texture = gl.createTexture();
    if (!texture) return null;
    try {
      bind(INK_UNIT, texture);
      const t = gl.TEXTURE_2D;
      gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(t, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
      if (gl.getError() !== gl.NO_ERROR) throw Error("Texture chữ không khả dụng");
    } catch (error) {
      gl.deleteTexture(texture);
      bound[INK_UNIT] = null;
      throw error;
    } finally {
      sheet.width = sheet.height = 1;
    }
    for (let i = 0; i < items.length; ++i) items[i].row = i / rows.length;
    return { x, y, w, h, texture, items, step: 1 / rows.length, bodyY, lift: clamp(heading * 0.30, 10, 21) };
  }

  function prepareInk() {
    if (!typeDirty && atlas && (!atlas.items.includes(slides[current]) ||
        waves.some(w => !atlas.items.includes(slides[w.slide])))) typeDirty = true;
    if (!typeDirty) return;
    discardAtlas();
    try { atlas = buildAtlas(); }
    catch (e) { console.warn("[slideshow] Dùng chữ DOM.", e.message); }
    typeDirty = false;
    if (!atlas) useInk(false);
  }

  function invalidateInk() {
    typeDirty = true;
    if (mode === "gl" && waves.length && visible()) {
      prepareInk();
      requestDraw();
    }
  }

  function previewText() {
    if (mode !== "gl" || !visible() || pending || waves.length >= maxWaves) return;
    const title = slides[target].text?.querySelector(".slide-title, h2");
    if (!title) return;
    const a = stage.getBoundingClientRect(), r = title.getBoundingClientRect();
    navigate(0, {
      x: Math.max(0, (r.left - a.left) * width / a.width - 80),
      y: (r.top + r.height * 0.52 - a.top) * height / a.height,
    });
  }

  // Đọc layout trước rồi mới ghi style, chỉ đo chữ đang hiện hoặc sắp hiện.
  const texts = new Set();
  function getDomOverlayParts(s) {
    if (!s.parts) {
      s.parts = s.text ? Array.from(s.text.querySelectorAll(".slide-brand, .slide-btn, .slide-cta")) : [];
      s.partAnims = new Map();
    }
    return s.parts;
  }

  function clearPartAnims(s, restoreOpacity) {
    if (s.partAnims) {
      for (const anim of s.partAnims.values()) anim.cancel();
      s.partAnims.clear();
    }
    for (const el of getDomOverlayParts(s)) {
      if (restoreOpacity === null) el.style.removeProperty("opacity");
      else el.style.opacity = restoreOpacity;
      el.style.removeProperty("translate");
    }
  }

  function resetText(glMode) {
    texts.clear();
    slides.forEach((s, i) => {
      s.anim?.cancel();
      s.anim = null;
      if (!s.text) return;
      if (glMode) {
        s.text.style.opacity = i === current ? "1" : "0";
        clearPartAnims(s, i === current ? "1" : "0");
      } else {
        s.text.style.removeProperty("opacity");
        clearPartAnims(s, null);
      }
    });
    if (glMode) texts.add(slides[current]);
  }

  function arrivalAt(el, sr, w) {
    const r = el.getBoundingClientRect();
    const dx = (r.left - sr.left + r.width * 0.5) * width / (sr.width || width) - w.x;
    const dy = (r.top - sr.top + r.height * 0.5) * height / (sr.height || height) - w.y;
    const f = Math.min(1, Math.hypot(dx, dy) / w.travel);
    return (1 - (1 - f) ** (1 / 1.35)) * w.duration;
  }

  function scheduleText(w) {
    const sr = stage.getBoundingClientRect();
    const usePerPart = !!atlas && slides.some(s => getDomOverlayParts(s).length > 0);
    texts.add(slides[w.slide]);

    if (usePerPart) {
      const partJobs = [];
      for (const s of texts) {
        if (!s.text) continue;
        const to = s === slides[w.slide] ? 1 : 0;
        for (const el of getDomOverlayParts(s)) {
          const arrival = arrivalAt(el, sr, w);
          const from = parseFloat(getComputedStyle(el).opacity);
          partJobs.push({ s, el, arrival, from: Number.isFinite(from) ? from : (to ? 0 : 1), to });
        }
      }
      const pendingPerSlide = new Map();
      for (const { s, el, arrival, from, to } of partJobs) {
        const prev = s.partAnims.get(el);
        if (prev) { prev.cancel(); s.partAnims.delete(el); }
        s.text.style.opacity = "1";
        el.style.opacity = String(to);
        if (!el.animate || Math.abs(from - to) < 0.01) continue;
        const frames = to ?
          [{ opacity: from, translate: "0 " + (1 - from) * 14 + "px" },
           { opacity: 0.98, translate: "0 -4px", offset: 0.42 },
           { opacity: 1, translate: "0 0" }] :
          [{ opacity: from, translate: "0 0" },
           { opacity: 0, translate: "0 -6px" }];
        const anim = el.animate(frames, {
          duration: to ? cfg.textIn : cfg.textOut,
          delay: Math.max(0, arrival - (to ? 45 : cfg.textOut * 0.5)),
          easing: to ? "cubic-bezier(0.2,0.7,0.2,1)" : "ease-in",
          fill: "both",
        });
        s.partAnims.set(el, anim);
        if (!to) pendingPerSlide.set(s, (pendingPerSlide.get(s) || 0) + 1);
        anim.onfinish = () => {
          if (s.partAnims.get(el) !== anim) return;
          anim.cancel();
          s.partAnims.delete(el);
          if (!to && s.partAnims.size === 0 && s !== slides[target]) {
            s.text.style.opacity = "0";
            texts.delete(s);
          }
        };
      }
      for (const s of Array.from(texts)) {
        if (s !== slides[w.slide] && !pendingPerSlide.has(s) && s.partAnims.size === 0) {
          s.text.style.opacity = "0";
          texts.delete(s);
        }
      }
      return;
    }

    const changes = [];
    for (const s of texts) {
      if (!s.text) continue;
      const targetEl = atlas && s.text.querySelector(".slide-btn, .slide-cta") || s.text;
      const arrival = arrivalAt(targetEl, sr, w);
      const from = parseFloat(getComputedStyle(s.text).opacity) || 0;
      changes.push({ s, arrival, from, to: s === slides[w.slide] ? 1 : 0 });
    }
    for (const { s, arrival, from, to } of changes) {
      s.anim?.cancel();
      s.anim = null;
      s.text.style.opacity = String(to);
      clearPartAnims(s, "1");
      if (!s.text.animate || Math.abs(from - to) < 0.01) {
        if (!to) texts.delete(s);
        continue;
      }
      const frames = to ?
        [{ opacity: from, translate: "0 " + (1 - from) * 13 + "px" },
         { opacity: 0.97, translate: "0 -4px", offset: 0.42 },
         { opacity: 1, translate: "0 0" }] :
        [{ opacity: from }, { opacity: 0 }];
      const anim = s.text.animate(frames, {
        duration: to ? cfg.textIn : cfg.textOut,
        delay: Math.max(0, arrival - (to ? 40 : cfg.textOut * 0.5)),
        easing: to ? "cubic-bezier(0.2,0.7,0.2,1)" : "ease-in", fill: "both",
      });
      s.anim = anim;
      anim.onfinish = () => {
        if (s.anim !== anim) return;
        anim.cancel();
        s.anim = null;
        if (!to) texts.delete(s);
      };
    }
  }

  function overlay(i) {
    function select(s, on) {
      s.el.classList.toggle("slide--active", on);
      s.el.toggleAttribute("inert", !on);
    }
    if (active === -1) slides.forEach((s, j) => select(s, i === j));
    else if (active !== i) {
      select(slides[active], false);
      select(slides[i], true);
    }
    active = i;
    if (counter) counter.textContent = (i + 1) + " of " + count;
  }

  function showPoster() {
    if (!poster) return;
    const s = slides[current];
    const src = srcOf(s);
    if (src && poster.src !== src) poster.src = src;
    poster.alt = s.img?.alt || "";
  }

  function stopAuto() {
    clearTimeout(timer);
    timer = 0;
  }

  function autoplay() {
    stopAuto();
    if (!visible() || paused || waves.length || pending || mode === "loading") return;
    timer = setTimeout(() => {
      timer = 0;
      if (visible() && !paused) go(1);
    }, cfg.autoplayDelay);
  }

  function updatePause() {
    stage.classList.toggle("is-paused", paused);
    if (!pause) return;
    pause.setAttribute("aria-label", paused ? "Play" : "Pause");
    pause.setAttribute("aria-pressed", String(paused));
    const icon = pause.querySelector("[data-pause-icon]");
    if (icon) icon.textContent = paused ? "▶" : "❚❚";
  }

  function release() {
    ++generation;
    clearTimeout(introTimer);
    useInk(false);
    discardAtlas();
    cancelAnimationFrame(raf);
    raf = 0;
    lastFrame = 0;
    cancelWarmup();
    stopAuto();
    pending = null;
    waves.length = 0;
    if (gl && !gl.isContextLost()) {
      for (const s of cache) gl.deleteTexture(s.tex);
      for (const pr of programs) gl.deleteProgram(pr.id);
      gl.useProgram(null);
      if (buffer) gl.deleteBuffer(buffer);
    }
    for (const s of slides) {
      s.tex = s.pending = null;
      s.failed = false;
    }
    cache.clear();
    bytes = 0;
    bound.fill(null);
    buffer = program = null;
    programs.length = 0;
    dirty = bindingsDirty = true;
  }

  function fallback(error) {
    if (disposed) return;
    if (error) console.warn("[slideshow] Chuyển sang CSS.", error.message);
    current = target;
    mode = "dom";
    release();
    resetText(false);
    if (canvas) canvas.style.visibility = "hidden";
    stage.classList.remove("slideshow--gl");
    showPoster();
    overlay(current);
    autoplay();
  }

  async function startGL() {
    if (!canvas || motion?.matches || disposed || mode !== "dom" || !visible()) {
      autoplay();
      return;
    }
    const token = ++generation;
    mode = "loading";
    stopAuto();
    try {
      await createGL(token);
      if (disposed || token !== generation || gl.isContextLost()) return;
      do {
        await prepare(slides[current]);
        if (disposed || token !== generation) return;
      } while (!slides[current].tex);
      mode = "gl";
      // Nếu trang bị ẩn trong lúc decode, chỉ bật canvas khi trình duyệt hiện lại.
      syncVisibility();
    } catch (error) {
      if (token === generation) fallback(error);
    }
  }

  function reveal() {
    measure();
    resetText(true);
    draw();
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", slides[current].img.alt);
    stage.classList.add("slideshow--gl");
    canvas.style.visibility = "visible";
    typeDirty = true;
    if (stage.dataset.textIntro === "true" && textPower) {
      introTimer = setTimeout(previewText, 520);
    }
    warmup();
  }

  async function go(delta, origin) {
    if (disposed || !visible() || waves.length >= maxWaves) return;
    const to = index(target + delta);
    const s = slides[to];
    stopAuto();
    cancelWarmup();
    target = to;
    if (mode !== "gl") {
      current = target;
      overlay(to);
      showPoster();
      autoplay();
      return;
    }
    // Chỉ yêu cầu gần nhất được bắt đầu nếu đang chờ mạng.
    pending = null;
    if (!s.tex || s.src !== srcOf(s)) {
      const request = pending = { slide: s };
      try {
        await prepare(s);
      } catch (error) {
        if (request === pending) fallback(error);
        return;
      }
      if (request !== pending) return;
      pending = null;
    }
    s.stamp = ++stamp;
    if (visible()) {
      spawn(to, origin);
      overlay(to);
    } else {
      current = target;
      waves.length = 0;
      useInk(false);
      dirty = bindingsDirty = true;
      resetText(true);
      overlay(current);
      canvas.setAttribute("aria-label", s.img.alt);
    }
  }

  let initialized = false;
  function syncVisibility() {
    if (!visible()) {
      cancelAnimationFrame(raf);
      raf = lastFrame = 0;
      stopAuto();
      cancelWarmup();
      return;
    }
    if (!initialized) {
      initialized = true;
      startGL();
      return;
    }
    if (mode === "gl") {
      if (!stage.classList.contains("slideshow--gl")) reveal();
      else {
        if (dirty || waves.length) requestDraw();
        if (!waves.length) warmup();
      }
    }
    autoplay();
  }

  let dpr = window.devicePixelRatio;
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (width === w && height === h && dpr === window.devicePixelRatio) return;
    width = w;
    height = h;
    dpr = window.devicePixelRatio;
    if (mode === "gl") {
      measure();
      invalidateInk();
    }
    syncVisibility();
  }

  function navigate(delta, origin) {
    const now = performance.now();
    if (now - lastInput < cfg.cooldown || !visible()) return;
    lastInput = now;
    go(delta, origin);
  }

  listen(previous, "click", e => { e.stopPropagation(); navigate(-1); });
  listen(next, "click", e => { e.stopPropagation(); navigate(1); });
  listen(pause, "click", e => {
    e.stopPropagation();
    paused = !paused;
    updatePause();
    autoplay();
  });

  let swipeUntil = 0, touch;
  listen(stage, "click", e => {
    if (performance.now() < swipeUntil || e.target.closest("button,a,.slide-nav,input,select,textarea")) return;
    const r = stage.getBoundingClientRect();
    const onText = textPower && mode === "gl" && e.target.closest(".slide-content .slide-title, .slide-content .slide-desc, .slide-content h2, .slide-content p");
    if (r.width && r.height) navigate(onText ? 0 : 1, {
      x: (e.clientX - r.left) * width / r.width,
      y: (e.clientY - r.top) * height / r.height,
    });
  });
  listen(window, "keydown", e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !visible()) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (!e.repeat && (e.key === "r" || e.key === "R")) previewText();
    else if (e.key === "ArrowRight") navigate(1);
    else if (e.key === "ArrowLeft") navigate(-1);
  });
  listen(stage, "touchstart", e => {
    touch = e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  listen(stage, "touchcancel", () => { touch = null; }, { passive: true });
  listen(stage, "touchend", e => {
    if (!touch) return;
    const end = e.changedTouches[0];
    const dx = touch.clientX - end.clientX, dy = touch.clientY - end.clientY;
    touch = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
      swipeUntil = performance.now() + cfg.cooldown;
      navigate(dx > 0 ? 1 : -1);
    }
  }, { passive: true });

  listen(canvas, "webglcontextlost", e => {
    e.preventDefault();
    fallback();
  });
  listen(canvas, "webglcontextrestored", () => {
    initialized = false;
    syncVisibility();
  });
  if (motion?.addEventListener) listen(motion, "change", () => {
    if (motion.matches) fallback();
    else {
      initialized = false;
      syncVisibility();
    }
  });
  listen(document.fonts, "loadingdone", invalidateInk);
  listen(document, "visibilitychange", syncVisibility);
  listen(window, "resize", resize, { passive: true });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    cleanup.push(() => ro.disconnect());
  }
  if (window.IntersectionObserver) {
    inView = false;
    const io = new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting;
      syncVisibility();
    });
    io.observe(stage);
    cleanup.push(() => io.disconnect());
  }

  stage.liquidWave = {
    // Đo nhịp vẽ nếu cần. Không tạo thêm vòng requestAnimationFrame.
    onFrame: null,
    previewText,
    refreshText: invalidateInk,
    destroy() {
      if (disposed) return;
      disposed = true;
      cleanup.forEach(fn => fn());
      release();
      resetText(false);
      stage.classList.remove("slideshow--gl");
      if (canvas) canvas.style.visibility = "hidden";
      showPoster();
      overlay(current);
      delete stage.liquidWave;
    },
  };
  if (canvas) canvas.style.visibility = "hidden";
  updatePause();
  overlay(current);
  showPoster();
  syncVisibility();
  return stage.liquidWave;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => initSlideshow(), { once: true });
} else initSlideshow();
