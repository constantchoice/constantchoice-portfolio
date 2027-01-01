/**
 * MobileThemeSurface
 * Одна тёмная плашка (прямоугольник + выступ-чёлка). Сдвигается по Y.
 *
 * Светлая тема: плашка сдвинута вверх (offset = -h) → виден выступ сверху справа.
 * Тёмная тема:  плашка сдвинута вниз (offset = -depth) → прямоугольник закрывает
 *               [0..h-depth], выступ [h-depth..h] справа, слева внизу — белый фон.
 *
 * Z-index:
 *   светлая тема + стабильно  → 50 (поверх контента)
 *   светлая тема + драг       → 1  (под контентом)
 *   тёмная тема (всегда)      → 1  (под контентом)
 */
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  class MobileThemeSurface {
    constructor(world, options = {}) {
      if (!world || !world.container) throw new Error('[MobileThemeSurface] MobileWorld required');
      this.world = world;
      this.container = world.container;
      this.options = {
        minSpan: 1 / 6,
        maxSpan: 5 / 6,
        notchDepth: 48,
        notchRadius: 22,
        hitHeight: 64,
        commitThreshold: 0.28,
        minDuration: 170,
        maxDuration: 390,
        ...options
      };

      this.theme = document.body.classList.contains('dark-theme') ? 'dark' : 'light';
      this.pageProgress = world.pageProgress;
      this.front = 0;
      this.direction = this.theme === 'light' ? 'down' : 'up';
      this.revealFromTheme = this.theme;
      this.revealToTheme = this.theme === 'light' ? 'dark' : 'light';
      this.drag = null;
      this.isDragging = false;
      this.isAnimating = false;
      this._raf = 0;
      this._renderRaf = 0;
      this._destroyed = false;

      this._build();
      this._bind();
      this._applyBaseTheme();
      this.resize();
      this.renderStableNotch();
      world.setThemeSurface(this);
    }

    _build() {
      this.track = document.createElement('div');
      this.track.className = 'mobile-theme-track';
      this.track.setAttribute('aria-hidden', 'true');

      this.base = document.createElement('div');
      this.base.className = 'mobile-theme-base';

      this.revealViewport = document.createElement('div');
      this.revealViewport.className = 'mobile-theme-reveal-viewport';
      this.revealViewport.setAttribute('aria-hidden', 'true');

      this.revealSvg = document.createElementNS(SVG_NS, 'svg');
      this.revealSvg.classList.add('mobile-theme-reveal-svg');
      this.revealSvg.setAttribute('preserveAspectRatio', 'none');

      this.revealPath = document.createElementNS(SVG_NS, 'path');
      this.revealPath.classList.add('mobile-theme-reveal-path');
      this.revealSvg.appendChild(this.revealPath);
      this.revealViewport.appendChild(this.revealSvg);
      this.track.append(this.base, this.revealViewport);

      this.notchLayer = document.createElement('div');
      this.notchLayer.className = 'mobile-notch-layer';

      this.notchSvg = document.createElementNS(SVG_NS, 'svg');
      this.notchSvg.classList.add('mobile-notch-svg');
      this.notchSvg.setAttribute('preserveAspectRatio', 'none');

      this.notchPath = document.createElementNS(SVG_NS, 'path');
      this.notchPath.classList.add('mobile-notch-shape');
      this.notchSvg.appendChild(this.notchPath);
      this.notchLayer.append(this.notchSvg, this.revealViewport);
      this.track.append(this.base); 

      this.hitArea = document.createElement('button');
      this.hitArea.type = 'button';
      this.hitArea.className = 'mobile-notch-hitarea';
      this.hitArea.setAttribute('aria-label', 'Тяните для смены темы');
      this.hitArea.setAttribute('aria-pressed', this.theme === 'dark' ? 'true' : 'false');

      this.container.insertBefore(this.track, this.world.world);
      this.container.insertBefore(this.notchLayer, this.world.world);
      this.container.appendChild(this.hitArea);

      this._updateNotchZ();
    }

    _updateNotchZ() {
      const light = this.theme === 'light';
      const active = this.isDragging || this.isAnimating;
      this.notchLayer.style.zIndex = (light && !active) ? '50' : '2';
    }

    _bind() {
      this._onPageProgress = (e) => {
        this.pageProgress = e.detail?.pageProgress ?? this.world.pageProgress;
        this._renderGeometry();
      };
      this._onClick = () => {
        if (this.isDragging || this.isAnimating || this.world.isDragging || this.world.isTransitioning) return;
        this.toggleTheme();
      };
      this._onKeyDown = (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.toggleTheme(); }
      };
      this.container.addEventListener('mobile:pageprogress', this._onPageProgress);
      this.hitArea.addEventListener('click', this._onClick);
      this.hitArea.addEventListener('keydown', this._onKeyDown);
    }

    _viewportWidth() { return Math.max(1, this.container.clientWidth || window.innerWidth || 1); }
    _viewportHeight() { return Math.max(1, this.container.clientHeight || window.visualViewport?.height || window.innerHeight || 1); }

    _notchWidth() {
      const n = clamp(this.pageProgress / Math.max(1, this.world.PAGE_COUNT - 1), 0, 1);
      const span = lerp(this.options.maxSpan, this.options.minSpan, n);
      return clamp(this._viewportWidth() * span, 42, this._viewportWidth());
    }

    _applyBaseTheme() {
      this.base.style.backgroundColor = '#ffffff';
      document.body.classList.toggle('dark-theme', this.theme === 'dark');
      document.body.dataset.mobileTheme = this.theme;
      this.hitArea.setAttribute('aria-pressed', this.theme === 'dark' ? 'true' : 'false');
    }

    _platePath(offset) {
      const w = this._viewportWidth();
      const h = this._viewportHeight();
      const nw = this._notchWidth();
      const depth = this.options.notchDepth;
      const r = Math.min(this.options.notchRadius, nw / 2, depth / 2);
      const xL = w - nw;
      const y0 = offset;
      const y1 = offset + h;
      const y2 = y1 + depth;

      const cmds = this.options.platePath;
      if (Array.isArray(cmds) && cmds.length) {
        const vars = { w, h, nw, depth, r, xL, y0, y1, y2, offset: y0 };
        const evalExpr = (expr) => {
          const cleaned = expr.replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (name) =>
            vars[name] !== undefined ? `(${vars[name]})` : name
          );
          if (!/^[\d\s+\-*/().,]+$/.test(cleaned)) throw new Error('bad expr: ' + expr);
          return Function(`"use strict"; return (${cleaned});`)();
        };
        return cmds.map(line => {
          const parts = line.trim().split(/\s+/);
          const cmd = parts[0];
          const args = parts.slice(1).map(evalExpr);
          return (cmd === 'Z' || cmd === 'z') ? 'Z' : cmd + ' ' + args.map(v => Number(v.toFixed(4))).join(' ');
        }).join(' ');
      }

      return [
        `M 0 ${y0}`,
        `H ${w}`,
        `V ${y2 - r}`,
        `Q ${w} ${y2} ${w} ${y2}`,
        `H ${xL + r}`,
        `Q ${xL} ${y2} ${xL} ${y2 - r}`,
        `Q ${xL} ${y1} ${xL - r} ${y1}`,
        `V ${y1}`,
        `H 0`,
        'Z'
      ].join(' ');
    }

    _stablePlatePath() {
      const depth = this.options.notchDepth;
      const dark = this.theme === 'dark';
      const offset = dark ? -depth : -this._viewportHeight();
      return this._platePath(offset);
    }

    _renderGeometry() {
      const w = this._viewportWidth();
      const h = this._viewportHeight();
      const depth = this.options.notchDepth;
      const nw = this._notchWidth();
      const dark = this.theme === 'dark';

      this.notchSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      this.revealSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      this.revealSvg.setAttribute('width', String(w));
      this.revealSvg.setAttribute('height', String(h));

      this.notchPath.setAttribute('d', this._stablePlatePath());
      this.notchPath.setAttribute('fill', '#1a1a1a');

      const hitH = Math.max(this.options.hitHeight, depth);
      if (dark) {
        this.hitArea.style.width = `${Math.max(44, w - nw)}px`;
        this.hitArea.style.height = `${hitH}px`;
        this.hitArea.style.left = '0px';
        this.hitArea.style.right = 'auto';
        this.hitArea.style.bottom = '0px';
        this.hitArea.style.top = 'auto';
      } else {
        this.hitArea.style.width = `${nw}px`;  
        this.hitArea.style.height = `${hitH}px`;
        this.hitArea.style.right = '0px';
        this.hitArea.style.left = 'auto';
        this.hitArea.style.top = '0px';
        this.hitArea.style.bottom = 'auto';
      }

      this.track.style.width = `${w * this.world.PAGE_COUNT}px`;
      this.track.style.transform = `translate3d(${-this.pageProgress * w}px,0,0)`;
      this.revealViewport.style.left = '0px';
      this.revealViewport.style.width = `${w}px`;
      this.revealViewport.style.height = `${h}px`;

      if (!this.isDragging && !this.isAnimating) {
        this.revealViewport.style.display = 'none';
        this.notchPath.style.opacity = '1';
        this._updateNotchZ();
      }
    }

    resize() {
      if (this.isDragging || this.isAnimating) this.cancelDrag(true);
      this._renderGeometry();
    }

    renderStableNotch() { this._renderGeometry(); }

    beginDrag(startY) {
      if (this.isDragging || this.isAnimating || this._destroyed) return false;
      this.direction = this.theme === 'light' ? 'down' : 'up';
      this.revealFromTheme = this.theme;
      this.revealToTheme = this.theme === 'light' ? 'dark' : 'light';
      this.drag = { startY, startTime: performance.now(), direction: this.direction, front: 0 };
      this.front = 0;
      this.isDragging = true;
      this.notchPath.style.opacity = '0';
      this.revealViewport.style.display = 'block';
      this._updateNotchZ();
      this._setFront(0, true);
      return true;
    }

    getDragDirection() { return this.drag?.direction || this.direction; }

    moveDrag(clientY, time = performance.now()) {
      if (!this.isDragging || !this.drag) return;
      const delta = this.drag.direction === 'down'
        ? clientY - this.drag.startY
        : this.drag.startY - clientY;
      const maxFront = this._viewportHeight() - this.options.notchDepth;
      this.front = clamp(delta, 0, maxFront);
      this.drag.front = this.front;
      this.drag.lastTime = time;
      this._setFront(this.front, true);
    }

    endDrag(directionalVelocity = 0) {
      if (!this.isDragging || !this.drag) return;
      const maxFront = this._viewportHeight() - this.options.notchDepth;
      const progress = clamp(this.front / maxFront, 0, 1);
      const shouldCommit = progress >= this.options.commitThreshold || directionalVelocity >= 0.55;
      const target = shouldCommit ? maxFront : 0;
      this.isDragging = false;
      this.drag = null;
      this._animateFront(target, shouldCommit);
    }

    cancelDrag(immediate = false) {
      if (!this.isDragging && !this.isAnimating) return;
      this.isDragging = false;
      this.drag = null;
      if (immediate) {
        this.isAnimating = false;
        if (this._raf) cancelAnimationFrame(this._raf);
        this._raf = 0;
        this.revealViewport.style.display = 'none';
        this.notchPath.style.opacity = '1';
        this.front = 0;
        this._updateNotchZ();
        this.renderStableNotch();
      } else {
        this._animateFront(0, false);
      }
    }

    _setFront(front, emit) {
      const h = this._viewportHeight();
      const depth = this.options.notchDepth;
      this.front = front;
      const light = this.direction === 'down';
      const offset = light ? (-h + front) : (-depth - front);
      this.revealPath.setAttribute('d', this._platePath(offset));
      this.revealPath.setAttribute('fill', '#1a1a1a');

      if (emit) {
        this.container.dispatchEvent(new CustomEvent('mobile:themeprogress', {
          detail: {
            progress: clamp(front / (h - depth), 0, 1),
            front,
            direction: this.direction,
            fromTheme: this.revealFromTheme,
            toTheme: this.revealToTheme,
            pageProgress: this.pageProgress,
            notchWidth: this._notchWidth(),
            viewportWidth: this._viewportWidth(),
            viewportHeight: h
          }
        }));
      }
    }

    _animateFront(target, commit) {
      if (this._raf) cancelAnimationFrame(this._raf);
      const from = this.front;
      const distance = Math.abs(target - from);
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const duration = reducedMotion
        ? 1
        : clamp(180 + distance * 0.24, this.options.minDuration, this.options.maxDuration);
      const start = performance.now();
      this.isAnimating = true;
      this.revealViewport.style.display = 'block';
      this._updateNotchZ();

      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 4);
        this._setFront(from + (target - from) * eased, true);

        if (t < 1) {
          this._raf = requestAnimationFrame(step);
          return;
        }

        this._raf = 0;
        this.isAnimating = false;
        this.front = target;
        if (commit) this._commitTheme();
        else {
          this.revealViewport.style.display = 'none';
          this.notchPath.style.opacity = '1';
          this._updateNotchZ();
          this.container.dispatchEvent(new CustomEvent('mobile:themecancel', { detail: { theme: this.theme } }));
        }
      };

      this._raf = requestAnimationFrame(step);
    }

    _commitTheme() {
      const previous = this.revealFromTheme;
      this.theme = this.revealToTheme;
      this._applyBaseTheme();

      // Синхронный commit-сигнал для менеджеров, которые рендерят отдельные
      // theme-сцены (например, два Cesium Viewer). Он приходит после последнего
      // mobile:themeprogress и до очистки SVG reveal в следующем кадре.
      this.container.dispatchEvent(new CustomEvent('mobile:themecommit', {
        detail: {
          theme: this.theme,
          previousTheme: previous,
          pageProgress: this.pageProgress,
          front: this.front,
          direction: this.direction
        }
      }));

      requestAnimationFrame(() => {
        this.direction = this.theme === 'light' ? 'down' : 'up';
        this.front = 0;
        this._renderGeometry();
        this.notchPath.style.opacity = '1';
        this.revealViewport.style.display = 'none';
        this._updateNotchZ();
        this.container.dispatchEvent(new CustomEvent('mobile:themechange', {
          detail: { theme: this.theme, previousTheme: previous, pageProgress: this.pageProgress }
        }));
      });
    }

    toggleTheme() {
      if (this.isDragging || this.isAnimating) return;
      this.direction = this.theme === 'light' ? 'down' : 'up';
      this.revealFromTheme = this.theme;
      this.revealToTheme = this.theme === 'light' ? 'dark' : 'light';
      this.front = 0;
      this.revealViewport.style.display = 'block';
      this.notchPath.style.opacity = '0';
      this._setFront(0, true);
      const maxFront = this._viewportHeight() - this.options.notchDepth;
      this._animateFront(maxFront, true);
    }

    destroy() {
      this._destroyed = true;
      if (this._raf) cancelAnimationFrame(this._raf);
      if (this._renderRaf) cancelAnimationFrame(this._renderRaf);
      this.container.removeEventListener('mobile:pageprogress', this._onPageProgress);
      this.hitArea.removeEventListener('click', this._onClick);
      this.hitArea.removeEventListener('keydown', this._onKeyDown);
      this.track.remove();
      this.notchLayer.remove();
      this.hitArea.remove();
    }
  }

  global.MobileThemeSurface = MobileThemeSurface;
})(window);