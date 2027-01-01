/**
 * DeviceManager
 * Detects a compact, touch-first device without relying on User-Agent alone.
 * Loaded before main.js so the desktop LineManager can be skipped on phones.
 */
(function (global) {
  'use strict';

  class DeviceManager {
    constructor(options = {}) {
      this.maxShortSide = Number(options.maxShortSide) || 760;
      this._isMobile = null;
      this._listeners = new Set();
      this._raf = 0;
      this._media = [
        window.matchMedia('(pointer: coarse)'),
        window.matchMedia('(hover: none)'),
        window.matchMedia('(any-pointer: fine)')
      ];

      this._onEnvironmentChange = this._scheduleApply.bind(this);
      this._media.forEach((mql) => {
        if (mql.addEventListener) mql.addEventListener('change', this._onEnvironmentChange);
        else if (mql.addListener) mql.addListener(this._onEnvironmentChange);
      });

      window.addEventListener('resize', this._onEnvironmentChange, { passive: true });
      window.addEventListener('orientationchange', this._onEnvironmentChange, { passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', this._onEnvironmentChange, { passive: true });
      }

      this._apply();
    }

    isMobile() { return this._isMobile === true; }
    isDesktop() { return this._isMobile === false; }

    onChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._listeners.add(callback);
      return () => this._listeners.delete(callback);
    }

    _detect() {
      const touch = (navigator.maxTouchPoints || 0) > 0;
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const noHover = window.matchMedia('(hover: none)').matches;
      const shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
      const compact = shortSide > 0 && shortSide <= this.maxShortSide;

      // A fine pointer connected to a touch device is usually a laptop/tablet
      // with a mouse. It should not be forced into the phone layout.
      const hasFinePointer = window.matchMedia('(any-pointer: fine)').matches;
      return Boolean(touch && coarse && noHover && compact && (!hasFinePointer || shortSide <= 600));
    }

    _scheduleApply() {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this._apply();
      });
    }

    _apply() {
      const next = this._detect();
      if (next === this._isMobile) return;

      const previous = this._isMobile;
      this._isMobile = next;
      if (document.body) {
        document.body.classList.toggle('mobile-mode', next);
        document.body.dataset.deviceMode = next ? 'mobile' : 'desktop';
      }

      this._listeners.forEach((callback) => {
        try { callback(next, previous); }
        catch (error) { console.error('[DeviceManager] listener failed:', error); }
      });
    }

    destroy() {
      this._media.forEach((mql) => {
        if (mql.removeEventListener) mql.removeEventListener('change', this._onEnvironmentChange);
        else if (mql.removeListener) mql.removeListener(this._onEnvironmentChange);
      });
      window.removeEventListener('resize', this._onEnvironmentChange);
      window.removeEventListener('orientationchange', this._onEnvironmentChange);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', this._onEnvironmentChange);
      }
      if (this._raf) cancelAnimationFrame(this._raf);
      this._listeners.clear();
    }
  }

  global.DeviceManager = DeviceManager;
  global.deviceManager = new DeviceManager();
})(window);
