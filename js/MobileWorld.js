  /**
   * MobileWorld
   * One horizontal track containing the existing four page nodes.
   * A single gesture coordinator arbitrates horizontal navigation,
   * native vertical scrolling, and vertical theme-dragging on the notch.
   */
  (function (global) {
    'use strict';

    class MobileWorld {
      constructor(options = {}) {
        this.container = typeof options.container === 'string'
          ? document.querySelector(options.container)
          : (options.container || document.querySelector('.pages-container'));
        if (!this.container) throw new Error('[MobileWorld] .pages-container not found');

        // Preserve the order used by the current mobile prototype.
        this.ORDER = options.order || ['page4', 'page1', 'page2', 'page3'];
        this.START_PAGE_ID = options.startPageId || 'page1';
        this.START_INDEX = Math.max(0, this.ORDER.indexOf(this.START_PAGE_ID));
        this.PAGE_COUNT = this.ORDER.length;

        this.activePage = this.START_INDEX;
        this.pageProgress = this.START_INDEX;
        this.isDragging = false;
        this.isTransitioning = false;
        this.themeSurface = null;

        this._gesture = null;
        this._animationFrame = 0;
        this._suppressClickUntil = 0;
        this._resizeFrame = 0;
        this._destroyed = false;

        this.SLOP = 8;
        this.AXIS_DOMINANCE = 1.18;
        this.PAGE_DISTANCE_RATIO = 0.16;
        this.PAGE_VELOCITY_THRESHOLD = 0.42; // CSS pixels per millisecond
        this.MIN_SNAP_MS = 190;
        this.MAX_SNAP_MS = 360;

        this._build();
        this._bind();
        this._applyProgress(this.START_INDEX);
        this._setActivePage(this.START_INDEX);
      }

      _build() {
        const pagesById = new Map(this.ORDER.map((id) => [id, document.getElementById(id)]));
        const missing = this.ORDER.filter((id) => !pagesById.get(id));
        if (missing.length) {
          throw new Error(`[MobileWorld] Missing page nodes: ${missing.join(', ')}`);
        }

        const world = document.createElement('div');
        world.className = 'mobile-world';
        world.setAttribute('data-mobile-world', '');

        const track = document.createElement('div');
        track.className = 'mobile-content-track';
        track.setAttribute('data-mobile-content-track', '');

        this.pages = this.ORDER.map((id) => pagesById.get(id));
        this.pages.forEach((page) => {
          page.classList.remove('active');
          page.dataset.mobilePage = page.id;
          track.appendChild(page); // Move the existing node; do not clone/destroy content.
        });

        world.appendChild(track);
        this.container.replaceChildren(world);

        this.world = world;
        this.track = track;
      }

      _bind() {
        this._onPointerDown = this._handlePointerDown.bind(this);
        this._onPointerMove = this._handlePointerMove.bind(this);
        this._onPointerUp = this._handlePointerUp.bind(this);
        this._onClickCapture = this._handleClickCapture.bind(this);
        this._onResize = this._handleResize.bind(this);

        // Pointerdown is passive: we only decide what a gesture means after the slop.
        this.container.addEventListener('pointerdown', this._onPointerDown, { passive: true });
        window.addEventListener('pointermove', this._onPointerMove, { passive: false });
        window.addEventListener('pointerup', this._onPointerUp, { passive: true });
        window.addEventListener('pointercancel', this._onPointerUp, { passive: true });
        this.container.addEventListener('click', this._onClickCapture, true);
        window.addEventListener('resize', this._onResize, { passive: true });
        window.addEventListener('orientationchange', this._onResize, { passive: true });
      }

      setThemeSurface(surface) {
        this.themeSurface = surface || null;
      }

      _isNotchTarget(target) {
        return Boolean(target && target.closest && target.closest('.mobile-notch-hitarea'));
      }

      _isGestureExcluded(target) {
        if (!target || !target.closest) return false;
        return Boolean(target.closest([
          'a', 'button:not(.mobile-notch-hitarea)', 'input', 'textarea', 'select',
          '[contenteditable="true"]', '[data-mobile-gesture-ignore]',
          '.gallery-container', '.mg-theme-stack', '.mg-host',
          '.cesium-viewer', '.cesium-widget', '.cesium-widget canvas',
          '.globe-marker', '.globe-preview', '.globe-preview-wrap', '.project-label',
          '.project-image', '.contact-button', '.floating-link', '.link-center',
          '.link-left', '.link-right', '.small-link', '.skill-icon',
          '.items-grid input', '.no-page-swipe'
        ].join(',')));
      }

      _handlePointerDown(event) {
        if (this._destroyed || this.isTransitioning || this._gesture || this.themeSurface?.isDragging || this.themeSurface?.isAnimating) return;
        if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;

        const fromNotch = this._isNotchTarget(event.target);
        const globeSwipe = Boolean(global.mobileApp?._managers?.gallery?._globeSwipe);
        if (!fromNotch && !globeSwipe && this._isGestureExcluded(event.target)) return;

        this._gesture = {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          // Cesium captures pointerdown on its canvas. Do not steal that capture
          // later when a drag outside the globe becomes a page swipe.
          cesiumPointer: Boolean(event.target?.closest?.('.cesium-widget canvas')),
          fromNotch,
          axis: null,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastY: event.clientY,
          lastTime: event.timeStamp || performance.now(),
          startProgress: this.pageProgress,
          startPage: this.activePage,
          dx: 0,
          dy: 0,
          velocityX: 0,
          velocityY: 0,
          moved: false
        };
      }

      _capturePointer(pointerId) {
        try {
          if (this.container.setPointerCapture) this.container.setPointerCapture(pointerId);
        } catch (_) { /* Safari can reject capture after a pointercancel; window listeners remain. */ }
      }

      _handlePointerMove(event) {
        const gesture = this._gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) return;

        const now = event.timeStamp || performance.now();
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;
        gesture.dx = dx;
        gesture.dy = dy;

        const sampleDt = Math.max(1, now - gesture.lastTime);
        const vx = (event.clientX - gesture.lastX) / sampleDt;
        const vy = (event.clientY - gesture.lastY) / sampleDt;
        gesture.velocityX = gesture.velocityX * 0.58 + vx * 0.42;
        gesture.velocityY = gesture.velocityY * 0.58 + vy * 0.42;
        gesture.lastX = event.clientX;
        gesture.lastY = event.clientY;
        gesture.lastTime = now;

        if (!gesture.axis) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < this.SLOP) return;

          const absX = Math.abs(dx);
          const absY = Math.abs(dy);
          if (gesture.fromNotch) {
            if (absX > absY * this.AXIS_DOMINANCE) gesture.axis = 'page';
            else if (absY > absX * this.AXIS_DOMINANCE) gesture.axis = 'theme';
            else return;
          } else {
            if (absX > absY * this.AXIS_DOMINANCE) gesture.axis = 'page';
            else if (absY > absX * this.AXIS_DOMINANCE) {
              // Let the browser own normal vertical scrolling. Do not call preventDefault.
              this._gesture = null;
              return;
            } else {
              return;
            }
          }

          gesture.moved = true;
          this.isDragging = true;
          // Keep Cesium's canvas capture intact so it receives pointerup and
          // can remove this contact from its internal multi-touch tracker.
          if (!gesture.cesiumPointer) this._capturePointer(event.pointerId);
        }

        if (gesture.axis === 'page') {
          if (event.cancelable) event.preventDefault();
          this._updatePageDrag(dx);
          return;
        }

        if (gesture.axis === 'theme') {
          if (event.cancelable) event.preventDefault();
          if (!this.themeSurface) return;
          if (!gesture.themeStarted) {
            gesture.themeStarted = this.themeSurface.beginDrag(gesture.startY);
            if (!gesture.themeStarted) return;
          }
          this.themeSurface.moveDrag(event.clientY, now);
        }
      }

      _updatePageDrag(dx) {
        const width = this._viewportWidth();
        const min = Math.max(0, this.activePage - 1);
        const max = Math.min(this.PAGE_COUNT - 1, this.activePage + 1);
        const raw = this._gesture.startProgress - dx / width;
        const progress = Math.max(min, Math.min(max, raw));
        this._applyProgress(progress);
      }

      _handlePointerUp(event) {
        const gesture = this._gesture;
        if (!gesture || event.pointerId !== gesture.pointerId) return;
        this._gesture = null;
        this.isDragging = false;
        const cancelled = event.type === 'pointercancel';

        if (gesture.axis === 'page') {
          if (cancelled) {
            this._suppressClickUntil = performance.now() + 420;
            this._animateTo(gesture.startPage, 0);
            return;
          }
          const width = this._viewportWidth();
          const dx = event.clientX - gesture.startX;
          const vx = gesture.velocityX;
          const distancePassed = Math.abs(dx) >= Math.max(52, width * this.PAGE_DISTANCE_RATIO);
          const velocityPassed = Math.abs(vx) >= this.PAGE_VELOCITY_THRESHOLD;
          let target = gesture.startPage;

          if (distancePassed || velocityPassed) {
            const direction = dx < 0 || (Math.abs(dx) < 12 && vx < 0) ? 1 : -1;
            target = Math.max(0, Math.min(this.PAGE_COUNT - 1, gesture.startPage + direction));
          }

          this._suppressClickUntil = performance.now() + 420;
          this._animateTo(target, vx);
          return;
        }

        if (gesture.axis === 'theme' && this.themeSurface && gesture.themeStarted) {
          this._suppressClickUntil = performance.now() + 420;
          if (cancelled) {
            this.themeSurface.cancelDrag(false);
            return;
          }
          const direction = this.themeSurface.getDragDirection();
          const directionalVelocity = gesture.velocityY * (direction === 'down' ? 1 : -1);
          this.themeSurface.endDrag(directionalVelocity);
        }
      }

      _handleClickCapture(event) {
        if (performance.now() > this._suppressClickUntil) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      }

      _viewportWidth() {
        return Math.max(1, this.container.clientWidth || window.innerWidth || 1);
      }

      _applyProgress(progress) {
        const clamped = Math.max(0, Math.min(this.PAGE_COUNT - 1, progress));
        this.pageProgress = clamped;
        const x = -clamped * this._viewportWidth();
        this.track.style.transform = `translate3d(${x}px, 0, 0)`;
        this.track.style.setProperty('--mobile-page-progress', String(clamped));

        this.container.dispatchEvent(new CustomEvent('mobile:pageprogress', {
          bubbles: false,
          detail: {
            pageProgress: clamped,
            activePage: this.activePage,
            pageId: this.ORDER[this.activePage]
          }
        }));
      }

      _animateTo(targetPage, velocity = 0) {
        const target = Math.max(0, Math.min(this.PAGE_COUNT - 1, targetPage));
        if (this._animationFrame) cancelAnimationFrame(this._animationFrame);

        const from = this.pageProgress;
        const delta = target - from;
        if (Math.abs(delta) < 0.001) {
          this._setActivePage(target);
          this._applyProgress(target);
          return;
        }

        this.isTransitioning = true;
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const duration = reducedMotion
          ? 1
          : Math.max(this.MIN_SNAP_MS, Math.min(this.MAX_SNAP_MS, 260 + Math.abs(delta) * 90 - Math.min(80, Math.abs(velocity) * 65)));
        const start = performance.now();

        const step = (now) => {
          const t = Math.min(1, (now - start) / duration);
          // Fast response at the beginning, a soft landing at the destination.
          const eased = 1 - Math.pow(1 - t, 4);
          this._applyProgress(from + delta * eased);

          if (t < 1) {
            this._animationFrame = requestAnimationFrame(step);
            return;
          }

          this._animationFrame = 0;
          this._applyProgress(target);
          this._setActivePage(target);
          this.isTransitioning = false;
        };

        this._animationFrame = requestAnimationFrame(step);
      }

      _setActivePage(index) {
        this.activePage = Math.max(0, Math.min(this.PAGE_COUNT - 1, index));
        this.pageProgress = this.activePage;
        this.pages.forEach((page, pageIndex) => {
          const active = pageIndex === this.activePage;
          page.classList.toggle('active', active);
          page.setAttribute('aria-hidden', active ? 'false' : 'true');
        });

        this.container.dispatchEvent(new CustomEvent('mobile:pagechange', {
          detail: {
            activePage: this.activePage,
            pageProgress: this.pageProgress,
            pageId: this.ORDER[this.activePage]
          }
        }));
      }

      _handleResize() {
        if (this._resizeFrame) cancelAnimationFrame(this._resizeFrame);
        this._resizeFrame = requestAnimationFrame(() => {
          this._resizeFrame = 0;
          if (this._gesture?.axis === 'theme' && this.themeSurface) this.themeSurface.cancelDrag(true);
          this._gesture = null;
          this.isDragging = false;
          if (this._animationFrame) cancelAnimationFrame(this._animationFrame);
          this._animationFrame = 0;
          this.isTransitioning = false;
          this._applyProgress(this.activePage);
          if (this.themeSurface) this.themeSurface.resize();
        });
      }

      goTo(page) {
        const index = typeof page === 'string' ? this.ORDER.indexOf(page) : Number(page);
        if (!Number.isFinite(index) || index < 0 || index >= this.PAGE_COUNT || this.isTransitioning) return;
        this._animateTo(index, 0);
      }

      getState() {
        return {
          activePage: this.activePage,
          activePageId: this.ORDER[this.activePage],
          pageProgress: this.pageProgress,
          isDragging: this.isDragging,
          isTransitioning: this.isTransitioning,
          order: [...this.ORDER]
        };
      }

      destroy() {
        this._destroyed = true;
        if (this._animationFrame) cancelAnimationFrame(this._animationFrame);
        if (this._resizeFrame) cancelAnimationFrame(this._resizeFrame);
        this.container.removeEventListener('pointerdown', this._onPointerDown);
        window.removeEventListener('pointermove', this._onPointerMove);
        window.removeEventListener('pointerup', this._onPointerUp);
        window.removeEventListener('pointercancel', this._onPointerUp);
        this.container.removeEventListener('click', this._onClickCapture, true);
        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('orientationchange', this._onResize);
      }
    }

    global.MobileWorld = MobileWorld;
  })(window);
