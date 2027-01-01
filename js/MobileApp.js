/**
 * MobileApp
 * Builds the mobile shell (MobileWorld + MobileThemeSurface) and initializes
 * the existing content managers (signature, page3, page4, Cesium gallery).
 * Desktop flow in main.js is untouched.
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

      // 1. Горизонтальная сцена 400vw
      this.world = new global.MobileWorld(global.MOBILE_CONFIG?.WORLD || {});

      // 2. Тематическая поверхность + чёлка
      this.themeSurface = new global.MobileThemeSurface(this.world, global.MOBILE_CONFIG?.NOTCH || {});
      this.world.setThemeSurface(this.themeSurface);

      document.body.classList.add('mobile-mode-ready');
      global.mobileApp = this;

      // 3. Контентные менеджеры (после сборки сцены, чтобы размеры были верны)
      requestAnimationFrame(() => {
        this._initContentManagers();
      });

      // 4. Реакция на смену режима
      this._unsubscribeDevice = this.device.onChange((isMobile) => {
        if (!isMobile && !this._destroyed) {
          window.location.reload();
        }
      });
    }

    _initContentManagers() {
      // --- Подпись на Main ---
      try {
        if (typeof initSignature === 'function') {
          initSignature();
        }
      } catch (e) {
        console.error('[MobileApp] signature', e);
      }

      // --- About (page3) ---
      try {
        if (typeof Page3Manager === 'function') {
          this._managers.page3 = new Page3Manager();
        }
      } catch (e) {
        console.error('[MobileApp] page3', e);
      }

      // --- Shop (page4) ---
      try {
        if (typeof Page4Manager === 'function') {
          this._managers.page4 = new Page4Manager();
        }
      } catch (e) {
        console.error('[MobileApp] page4', e);
      }

      // --- Gallery (Cesium) ---
      try {
        if (typeof initGallery === 'function') {
          initGallery();
        }
      } catch (e) {
        console.error('[MobileApp] gallery', e);
      }

      // --- Настройка Cesium для мобилы:
      //     1 палец — вращение планеты,
      //     2 пальца — ТОЛЬКО zoom (без вращения/панорамы/наклона)
      setTimeout(() => {
        if (window.cesiumViewer && window.Cesium) {
          try {
            const ctrl = window.cesiumViewer.scene.screenSpaceCameraController;

            // Один палец — вращение (как на десктопе)
            ctrl.rotateEventTypes = Cesium.CameraEventType.LEFT_DRAG;

            // Два пальца — только zoom
            ctrl.zoomEventTypes = Cesium.CameraEventType.PINCH;

            // Отключаем всё лишнее
            ctrl.tiltEventTypes = [];
            ctrl.translateEventTypes = [];
            ctrl.lookEventTypes = [];
            ctrl.enableTranslate = false;
            ctrl.enableTilt = false;
            ctrl.enableLook = false;

          } catch (e) {
            console.error('[MobileApp] Cesium config', e);
          }
        }
      }, 600);
    }

    getState() {
      return {
        enabled: this.enabled,
        world: this.world?.getState() || null,
        theme: this.themeSurface?.theme || null
      };
    }

    destroy() {
      this._destroyed = true;
      if (this._unsubscribeDevice) this._unsubscribeDevice();
      if (this.themeSurface) this.themeSurface.destroy();
      if (this.world) this.world.destroy();
      document.body.classList.remove('mobile-mode-ready');
      if (global.mobileApp === this) delete global.mobileApp;
    }
  }

  global.MobileApp = MobileApp;
})(window);