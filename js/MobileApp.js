/**
 * MobileApp
 * Собирает мобильную сцену (MobileWorld + MobileThemeSurface) и запускает
 * существующие контентные менеджеры. Десктопный flow в main.js не затрагивается.
 */
(function (global) {
  'use strict';

  class MobileApp {
    constructor(options = {}) {
      this.device = global.deviceManager;
      this.world = null;
      this.themeSurface = null;
      this._unsubscribeDevice = null;
      this._destroyed = false;
      this._managers = {};
      this._initRaf = 0;
      this._signatureCleanup = null;
      this.options = options;

      if (!this.device || !this.device.isMobile()) {
        this.enabled = false;
        return;
      }

      this.enabled = true;
      this._init(options);
    }

    _init(options) {
      if (global.mobileApp && global.mobileApp !== this) {
        console.warn('[MobileApp] An instance already exists; refusing duplicate initialization.');
        this.enabled = false;
        return;
      }

      try {
        // 1. Горизонтальная сцена 400vw.
        this.world = new global.MobileWorld(global.MOBILE_CONFIG?.WORLD || {});

        // 2. Тематическая поверхность + чёлка.
        this.themeSurface = new global.MobileThemeSurface(
          this.world,
          global.MOBILE_CONFIG?.NOTCH || {}
        );
        this.world.setThemeSurface(this.themeSurface);

        document.body.classList.add('mobile-mode-ready');
        global.mobileApp = this;

        // Контентные менеджеры запускаем после первого layout pass.
        this._initRaf = requestAnimationFrame(() => {
          this._initRaf = 0;
          if (!this._destroyed) this._initContentManagers();
        });

        // При переходе в desktop перезагружаем страницу в обычном режиме.
        if (typeof this.device.onChange === 'function') {
          this._unsubscribeDevice = this.device.onChange(isMobile => {
            if (!isMobile && !this._destroyed) {
              window.location.reload();
            }
          });
        }
      } catch (error) {
        console.error('[MobileApp] initialization failed:', error);
        this.destroy();
        this.enabled = false;
      }
    }

    _initContentManagers() {
      if (this._destroyed) return;

      // --- Подпись на Main ---
      try {
        if (typeof initSignature === 'function') {
          const cleanup = initSignature();
          if (typeof cleanup === 'function') this._signatureCleanup = cleanup;
        }
      } catch (error) {
        console.error('[MobileApp] signature', error);
      }

      // --- About (page3) ---
      try {
        if (typeof Page3Manager === 'function') {
          this._managers.page3 = new Page3Manager();
        }
      } catch (error) {
        console.error('[MobileApp] page3', error);
      }

      // --- Shop (page4) ---
      try {
        if (typeof Page4Manager === 'function') {
          this._managers.page4 = new Page4Manager();
        }
      } catch (error) {
        console.error('[MobileApp] page4', error);
      }

      // --- Gallery (Cesium) ---
      try {
        if (typeof global.MobileGallery === 'function') {
          this._managers.gallery = new global.MobileGallery('page2');
          this._managers.gallery.setThemeSurface(this.themeSurface, this.world);
        }
      } catch (error) {
        console.error('[MobileApp] gallery', error);
      }

      // Управление Cesium touch-жестами теперь настраивается внутри MobileGallery
      // отдельно для обоих Viewer'ов. Старый global.cesiumViewer здесь намеренно
      // не трогаем: он может быть не тем экземпляром, который виден на Gallery.
    }

    getState() {
      return {
        enabled: this.enabled,
        world: this.world?.getState?.() || null,
        theme: this.themeSurface?.theme || null,
        gallery: this._managers.gallery?.getState?.() || null
      };
    }

    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;

      if (this._initRaf) {
        cancelAnimationFrame(this._initRaf);
        this._initRaf = 0;
      }

      if (typeof this._unsubscribeDevice === 'function') {
        try { this._unsubscribeDevice(); } catch (error) {}
      }
      this._unsubscribeDevice = null;

      if (typeof this._signatureCleanup === 'function') {
        try { this._signatureCleanup(); } catch (error) {}
      }
      this._signatureCleanup = null;

      // Сначала уничтожаем менеджеры, которые используют world / surface.
      Object.values(this._managers).forEach(manager => {
        try {
          if (manager && typeof manager.destroy === 'function') manager.destroy();
        } catch (error) {
          console.warn('[MobileApp] manager destroy failed:', error);
        }
      });
      this._managers = {};

      try { this.themeSurface?.destroy?.(); } catch (error) {}
      try { this.world?.destroy?.(); } catch (error) {}

      this.themeSurface = null;
      this.world = null;

      document.body.classList.remove('mobile-mode-ready');
      if (global.mobileApp === this) delete global.mobileApp;
    }
  }

  global.MobileApp = MobileApp;
})(window);
