/**
 * MobileGallery — два синхронизированных Cesium Viewer (light / dark)
 * для мобильной Gallery + HTML-маркеры и превью проектов.
 *
 * Взаимодействие:
 *   - pointerdown на шаре (pickEllipsoid) → Cesium (rotate 1 палец / zoom 2 пальца)
 *   - pointerdown вне шара → свайп (Cesium отключается, MobileWorld листает)
 *   - zoomFactor 1.5 (быстрее pinch-zoom)
 */
(function (global) {
  'use strict';

  class MobileGallery {
    constructor(containerId = 'page2') {
      this.container = document.getElementById(containerId);
      if (!this.container) {
        console.warn('[MobileGallery] Container not found:', containerId);
        return;
      }
      if (!global.Cesium) {
        console.error('[MobileGallery] Cesium is not available.');
        return;
      }

      this.cfg = (global.MOBILE_CONFIG && global.MOBILE_CONFIG.GALLERY) || {};

      this.galleryContainer = null;
      this.planetStack = null;
      this.lightHost = null;
      this.darkHost = null;
      this.lightViewer = null;
      this.darkViewer = null;
      this.activeViewer = null;

      this.projects = [];
      this.currentTheme = this._readDomTheme();
      this.themeSurface = null;
      this.world = null;

      this._destroyed = false;
      this._syncing = false;
      this._cameraSyncRemovers = [];
      this._listeners = [];
      this._resizeObserver = null;
      this._resizeHandler = null;
      this._resizeRaf = 0;
      this._markerRaf = 0;

      this._transitionDirection = null;
      this._lastMaskDetail = null;

      this._previewsVisible = false;

      // Единый владелец текущей последовательности касаний.
      // globe = Cesium, page = горизонтальный свайп страницы,
      // notch / overlay = жест принадлежит соответствующему HTML-элементу.
      this._globeSwipe = false;
      this._globePointers = new Set();
      this._globeGestureOwner = null;

      this._build();
      this._bindMask();
      this._bindResize();
      this._bindGlobePick();
      this._startMarkerLoop();

      console.log('[MobileGallery] init, theme =', this.currentTheme);
    }

    _readDomTheme() {
      return document.body.classList.contains('dark-theme') ? 'dark' : 'light';
    }

    _build() {
      this.galleryContainer = document.createElement('div');
      this.galleryContainer.className = 'gallery-container';
      Object.assign(this.galleryContainer.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        zIndex: '1',
        isolation: 'isolate'
      });
      this.container.appendChild(this.galleryContainer);

      this.planetStack = document.createElement('div');
      this.planetStack.className = 'mg-theme-stack';
      Object.assign(this.planetStack.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        zIndex: '0',
        isolation: 'isolate',
        pointerEvents: 'none'
      });
      this.galleryContainer.appendChild(this.planetStack);

      this.lightHost = this._createHost('light');
      this.darkHost = this._createHost('dark');
      this.planetStack.appendChild(this.lightHost);
      this.planetStack.appendChild(this.darkHost);

      this.lightViewer = this._createViewer(this.lightHost, 'light');
      this.darkViewer = this._createViewer(this.darkHost, 'dark');

      this.activeViewer = this.currentTheme === 'dark'
        ? this.darkViewer
        : this.lightViewer;

      this._bindCameraSync();
      this._bindController(this.lightViewer);
      this._bindController(this.darkViewer);

      (global.PROJECTS || []).forEach(project => this.addProject(project));

      this._applyStableTheme(this.currentTheme, { emit: false });
    }

    _createHost(themeName) {
      const host = document.createElement('div');
      host.className = `mg-host mg-host--${themeName}`;
      Object.assign(host.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        display: 'block',
        visibility: 'visible',
        overflow: 'hidden',
        background: 'transparent',
        clipPath: 'none',
        webkitClipPath: 'none',
        pointerEvents: 'none',
        zIndex: '0'
      });
      return host;
    }

    _createViewer(host, themeName) {
      const Cesium = global.Cesium;
      const themeCfg = this.cfg[themeName] || this.cfg.light || {};
      const aa = themeCfg.antialiasing || { msaaSamples: 4, fxaa: true, resolutionScale: 1.0 };

      const viewer = new Cesium.Viewer(host, {
        geocoder: false, baseLayerPicker: false, homeButton: false,
        sceneModePicker: false, navigationHelpButton: false,
        animation: false, timeline: false, fullscreenButton: false,
        infoBox: false, selectionIndicator: false,
        skyBox: themeCfg.skyBox,
        orderIndependentTranslucency: false,
        contextOptions: {
          webgl: { alpha: themeCfg.webglAlpha ?? true, antialias: true },
          requestWebgl2: true
        },
        msaaSamples: aa.msaaSamples,
        baseLayer: new Cesium.ImageryLayer(
          new Cesium.UrlTemplateImageryProvider({
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            credit: '© OpenStreetMap contributors',
            maximumLevel: 19
          })
        )
      });

      const viewerRoot = host.querySelector('.cesium-viewer');
      if (viewerRoot) {
        Object.assign(viewerRoot.style, {
          position: 'absolute', inset: '0', width: '100%', height: '100%'
        });
      }

      // Скрыть Cesium ion кредиты
      if (viewer._cesiumWidget && viewer._cesiumWidget._creditContainer) {
        viewer._cesiumWidget._creditContainer.style.display = 'none';
      }

      const scene = viewer.scene;
      if (scene.skyAtmosphere) scene.skyAtmosphere.show = themeCfg.skyAtmosphere;
      scene.backgroundColor = themeCfg.backgroundColor || Cesium.Color.TRANSPARENT;
      if (scene.sun) scene.sun.show = false;
      if (scene.moon) scene.moon.show = false;
      scene.highDynamicRange = false;

      if (themeCfg.imagery) {
        const layer = viewer.imageryLayers.get(0);
        if (layer) {
          const im = themeCfg.imagery;
          if (im.brightness !== undefined) layer.brightness = im.brightness;
          if (im.contrast !== undefined) layer.contrast = im.contrast;
          if (im.gamma !== undefined) layer.gamma = im.gamma;
          if (im.hue !== undefined) layer.hue = im.hue;
          if (im.saturation !== undefined) layer.saturation = im.saturation;
        }
      }

      if (themeCfg.atmosphere && scene.atmosphere) {
        const at = themeCfg.atmosphere;
        if (at.hueShift !== undefined) scene.atmosphere.hueShift = at.hueShift;
        if (at.saturationShift !== undefined) scene.atmosphere.saturationShift = at.saturationShift;
        if (at.brightnessShift !== undefined) scene.atmosphere.brightnessShift = at.brightnessShift;
      }

      if (themeCfg.postProcess) {
        const pp = themeCfg.postProcess;
        if (pp.bloom && pp.bloom.enabled) {
          const bloom = scene.postProcessStages.bloom;
          bloom.enabled = false;
          if (pp.bloom.contrast !== undefined) bloom.uniforms.contrast = pp.bloom.contrast;
          if (pp.bloom.brightness !== undefined) bloom.uniforms.brightness = pp.bloom.brightness;
          if (pp.bloom.glowOnly !== undefined) bloom.uniforms.glowOnly = pp.bloom.glowOnly;
        }
        if (pp.exposure !== undefined && pp.exposure !== 1.0) {
          const exposureStage = scene.postProcessStages.exposure;
          if (exposureStage && exposureStage.uniforms) {
            exposureStage.uniforms.exposure = pp.exposure;
          }
        }
      }

      const filter = themeCfg.cssFilter;
      if (filter && filter.enabled) {
        const parts = [];
        const brightness = filter.brightness ?? 1;
        const contrast = filter.contrast ?? 1;
        const saturate = filter.saturate ?? 1;
        const hueRotate = filter.hueRotate ?? 0;
        const sepia = filter.sepia ?? 0;
        const grayscale = filter.grayscale ?? 0;
        const invert = filter.invert ?? 0;
        if (brightness !== 1) parts.push(`brightness(${brightness})`);
        if (contrast !== 1) parts.push(`contrast(${contrast})`);
        if (saturate !== 1) parts.push(`saturate(${saturate})`);
        if (hueRotate !== 0) parts.push(`hue-rotate(${hueRotate}deg)`);
        if (sepia !== 0) parts.push(`sepia(${sepia})`);
        if (grayscale !== 0) parts.push(`grayscale(${grayscale})`);
        if (invert !== 0) parts.push(`invert(${invert})`);
        scene.canvas.style.filter = parts.join(' ') || 'none';
      }

      if (aa.fxaa && scene.postProcessStages.fxaa) {
        scene.postProcessStages.fxaa.enabled = true;
      }
      if (aa.resolutionScale !== undefined && aa.resolutionScale !== 1.0) {
        viewer.resolutionScale = aa.resolutionScale;
      }

      const cameraCfg = this.cfg.camera || {};
      const controller = scene.screenSpaceCameraController;
      controller.minimumZoomDistance = cameraCfg.minZoomDistance ?? 1000;
      controller.maximumZoomDistance = cameraCfg.maxZoomDistance ?? 30000000;
      controller.inertiaZoom = cameraCfg.inertiaZoom ?? 0.8;
      controller.inertiaSpin = cameraCfg.inertiaSpin ?? 0.9;
      controller.inertiaTranslate = cameraCfg.inertiaTranslate ?? 0.9;

      // Ускоренный pinch-zoom (в 1.5 раза)
      controller.zoomFactor = 1.5;

      const initial = this.cfg.initialCamera || { lat: 20, lng: 0, height: 25000000 };
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(initial.lng, initial.lat, initial.height)
      });

      controller.rotateEventTypes = Cesium.CameraEventType.LEFT_DRAG;
      controller.zoomEventTypes = Cesium.CameraEventType.PINCH;
      controller.tiltEventTypes = [];
      controller.translateEventTypes = [];
      controller.lookEventTypes = [];
      controller.enableTranslate = false;
      controller.enableTilt = false;
      controller.enableLook = false;

      return viewer;
    }

    // -------------------------------------------------------------------------
    // Pick: шар vs пустое пространство (для свайпа вне шара)
    // -------------------------------------------------------------------------

    _bindGlobePick() {
      const Cesium = global.Cesium;
      const overlaySelector = [
        'a', 'button:not(.mobile-notch-hitarea)', 'input', 'textarea', 'select',
        '[contenteditable="true"]', '[data-mobile-gesture-ignore]',
        '.globe-marker', '.globe-preview', '.globe-preview-wrap',
        '.project-label', '.project-image', '.contact-button',
        '.floating-link', '.link-center', '.link-left', '.link-right',
        '.small-link', '.skill-icon', '.items-grid input', '.no-page-swipe'
      ].join(',');

      // Capture на document нужен, чтобы первый палец на чёлке тоже фиксировал
      // владельца жеста до того, как второй палец попадёт на canvas Cesium.
      this._onGlobePointerDown = (e) => {
        if (this._destroyed) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        const target = e.target;
        const fromNotch = Boolean(target?.closest?.('.mobile-notch-hitarea'));
        const inGallery = Boolean(
          this.galleryContainer &&
          (target === this.galleryContainer || this.galleryContainer.contains(target))
        );

        // Первый палец выбирает владельца. Второй и последующие пальцы
        // присоединяются к тому же жесту, но не переклассифицируют его.
        if (this._globePointers.size === 0) {
          if (!this._isGalleryActive(this.world?.pageProgress)) return;
          if (!fromNotch && !inGallery) return;

          const viewer = this.activeViewer;
          if (!viewer) return;

          if (fromNotch) {
            this._globeGestureOwner = 'notch';
          } else {
            const canvas = viewer.scene.canvas;
            const isCanvas = target === canvas || target?.closest?.('.cesium-widget canvas') === canvas;
            const isOverlay = Boolean(target?.closest?.(overlaySelector));

            if (isOverlay) {
              this._globeGestureOwner = 'overlay';
            } else if (!isCanvas) {
              // Пустая область оболочки галереи — это свайп страницы.
              this._globeGestureOwner = 'page';
            } else {
              const rect = canvas.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              let onGlobe = false;

              try {
                const cartesian = viewer.scene.camera.pickEllipsoid(
                  new Cesium.Cartesian2(x, y),
                  viewer.scene.globe.ellipsoid
                );
                onGlobe = Boolean(cartesian);
              } catch (error) {
                onGlobe = false;
              }

              this._globeGestureOwner = onGlobe ? 'globe' : 'page';
            }
          }
        }

        this._globePointers.add(e.pointerId);
        this._globeSwipe = this._globeGestureOwner === 'page';

        const viewer = this.activeViewer;
        if (viewer) {
          this._setControllerEnabled(viewer, this._globeGestureOwner === 'globe');
        }
      };

      this._onGlobePointerUp = (e) => {
        if (this._destroyed || !this._globePointers.has(e.pointerId)) return;

        this._globePointers.delete(e.pointerId);
        if (this._globePointers.size > 0) return;

        // Контроллер возвращается только после завершения всей multi-touch-сессии.
        this._globeGestureOwner = null;
        this._globeSwipe = false;

        const viewer = this.activeViewer;
        if (viewer) this._setControllerEnabled(viewer, true);
      };

      document.addEventListener('pointerdown', this._onGlobePointerDown, true);
      window.addEventListener('pointerup', this._onGlobePointerUp);
      window.addEventListener('pointercancel', this._onGlobePointerUp);
    }

    // -------------------------------------------------------------------------
    // Маска / переход темы
    // -------------------------------------------------------------------------

    _bindMask() {
      this._eventTarget = this.world?.container || document.querySelector('.pages-container') || this.container;

      this._listen(this._eventTarget, 'mobile:themeprogress', e => this._updateMask(e.detail));
      this._listen(this._eventTarget, 'mobile:pageprogress', e => this._updateNotchVisibility(e.detail?.pageProgress));
      this._listen(this._eventTarget, 'mobile:pagechange', e => this._updateNotchVisibility(e.detail?.pageProgress));

      this._listen(this._eventTarget, 'mobile:themecommit', e => {
        const theme = e.detail?.theme || this._readDomTheme();
        this._applyStableTheme(theme);
        this._updateNotchVisibility(e.detail?.pageProgress ?? this.world?.pageProgress ?? 0);
      });
      this._listen(this._eventTarget, 'mobile:themechange', e => {
        const theme = e.detail?.theme || this._readDomTheme();
        this._applyStableTheme(theme);
        this._updateNotchVisibility(e.detail?.pageProgress ?? this.world?.pageProgress ?? 0);
      });
      this._listen(this._eventTarget, 'mobile:themecancel', e => {
        const theme = e.detail?.theme || this.currentTheme;
        this._applyStableTheme(theme);
        this._updateNotchVisibility(this.world?.pageProgress ?? 0);
      });

      this._updateNotchVisibility(this.world?.pageProgress ?? 0);
    }

    _listen(target, type, handler) {
      if (!target) return;
      target.addEventListener(type, handler);
      this._listeners.push({ target, type, handler });
    }

    _isGalleryActive(pageProgress) {
      return Math.abs(Number(pageProgress) - 2) < 0.5;
    }

    _updateNotchVisibility(pageProgress) {
      const ts = this.themeSurface;
      if (!ts?.notchPath || pageProgress === undefined) return;

      const reveal = ts.revealViewport;
      if (!reveal) return;

      const pageIndex = Math.round(Number(pageProgress));
      const pageId = this.world?.ORDER?.[pageIndex];
      const inGallery = this._isGalleryActive(pageProgress);

      let targetParent = ts.notchLayer;
      if (inGallery) targetParent = this.planetStack;
      else if (pageId === 'page1' || pageId === 'page3') targetParent = document.getElementById(pageId);

      if (targetParent && reveal.parentNode !== targetParent) {
        targetParent.appendChild(reveal);
      }

      ts._galleryRevealOverlay = inGallery;
      ts._pageRevealOverlay = !inGallery && (pageId === 'page1' || pageId === 'page3');

      Object.assign(reveal.style, { zIndex: '1', pointerEvents: 'none' });
      if (ts._pageRevealOverlay) reveal.style.position = 'absolute';

      ts._renderGeometry?.();

      if (!ts.isDragging && !ts.isAnimating) {
        ts.notchPath.style.opacity = '1';
      }
    }

    _updateMask(detail) {
      if (this._destroyed || !detail || !this.themeSurface) return;
      const direction = detail.direction;
      const front = Number(detail.front);
      if ((direction !== 'down' && direction !== 'up') || !Number.isFinite(front)) return;

      const surface = this.themeSurface;
      const height = surface._viewportHeight();
      const depth = surface.options.notchDepth;
      const offset = direction === 'down' ? (-height + front) : (-depth - front);

      const pathData = surface._platePath(offset);
      if (!pathData) return;

      this._transitionDirection = direction;
      this._lastMaskDetail = { ...detail, front, direction };
      this._showPlateTransitionLayers(pathData, direction);
    }

    _showPlateTransitionLayers(pathData, direction) {
      [this.lightHost, this.darkHost].forEach(host => {
        host.style.display = 'block';
        host.style.visibility = 'visible';
        host.style.opacity = '1';
        host.style.pointerEvents = 'none';
      });

      this.lightHost.style.zIndex = '0';
      this._setHostClip(this.lightHost, '');

      const reveal = this.themeSurface?.revealViewport;
      if (reveal) {
        reveal.style.zIndex = '1';
        reveal.style.pointerEvents = 'none';
      }

      this.darkHost.style.zIndex = '2';
      this._setHostClip(this.darkHost, pathData);

      this._setActiveViewer(direction === 'down' ? this.lightViewer : this.darkViewer);
    }

    _setHostClip(host, pathData) {
      if (!host) return;
      if (pathData) {
        const clip = `path("${pathData}")`;
        host.style.clipPath = clip;
        host.style.webkitClipPath = clip;
      } else {
        host.style.clipPath = 'none';
        host.style.webkitClipPath = 'none';
      }
    }

    _applyStableTheme(theme, options = {}) {
      if (!this.lightHost || !this.darkHost) return;
      const nextTheme = theme === 'dark' ? 'dark' : 'light';
      const previousTheme = this.currentTheme;

      this.currentTheme = nextTheme;
      this._transitionDirection = null;
      this._lastMaskDetail = null;

      this.lightHost.style.zIndex = '0';
      if (this.themeSurface?.revealViewport) this.themeSurface.revealViewport.style.zIndex = '1';
      this.darkHost.style.zIndex = '2';

      [this.lightHost, this.darkHost].forEach(host => {
        host.style.display = 'block';
        host.style.visibility = 'visible';
        host.style.pointerEvents = 'none';
        host.style.opacity = '1';
      });

      if (nextTheme === 'dark') {
        this.darkHost.style.opacity = '1';
        this._setHostClip(this.darkHost, '');
        this.darkHost.style.pointerEvents = 'auto';

        this.lightHost.style.opacity = '0';
        this._setHostClip(this.lightHost, '');

        this._setActiveViewer(this.darkViewer);
      } else {
        this.lightHost.style.opacity = '1';
        this._setHostClip(this.lightHost, '');
        this.lightHost.style.pointerEvents = 'auto';

        const notchPath = this._getHiddenPlatePath();
        this.darkHost.style.opacity = notchPath ? '1' : '0';
        this._setHostClip(this.darkHost, notchPath);

        this._setActiveViewer(this.lightViewer);
      }

      if (options.emit !== false && previousTheme !== nextTheme) {
        this.galleryContainer.dispatchEvent(new CustomEvent('mg:themechange', { detail: { theme: nextTheme } }));
        console.log('[MobileGallery] theme →', nextTheme);
      }
    }

    _getHiddenPlatePath() {
      const surface = this.themeSurface;
      if (!surface || typeof surface._platePath !== 'function') return '';
      const height = surface._viewportHeight?.() ?? window.innerHeight;
      try {
        return surface._platePath(-height) || '';
      } catch (error) {
        return '';
      }
    }

    _setActiveViewer(viewer) {
      if (!viewer) return;
      const changed = this.activeViewer !== viewer;
      this.activeViewer = viewer;
      const gestureAllowsCamera = !this._globeGestureOwner || this._globeGestureOwner === 'globe';
      this._setControllerEnabled(this.lightViewer, viewer === this.lightViewer && gestureAllowsCamera);
      this._setControllerEnabled(this.darkViewer, viewer === this.darkViewer && gestureAllowsCamera);
      if (changed) {
        const otherViewer = viewer === this.lightViewer ? this.darkViewer : this.lightViewer;
        this._copyCamera(viewer, otherViewer);
      }
    }

    _setControllerEnabled(viewer, enabled) {
      const controller = viewer?.scene?.screenSpaceCameraController;
      if (!controller) return;
      controller.enableInputs = enabled;
      controller.enableRotate = enabled;
      controller.enableZoom = enabled;
      controller.enableTranslate = false;
      controller.enableTilt = false;
      controller.enableLook = false;

      // 1 палец — только вращение, 2 пальца — только zoom (pinch)
      controller.rotateEventTypes = global.Cesium.CameraEventType.LEFT_DRAG;
      controller.zoomEventTypes = global.Cesium.CameraEventType.PINCH;
      controller.tiltEventTypes = [];
      controller.translateEventTypes = [];
      controller.lookEventTypes = [];
      controller.zoomFactor = 1.5;
    }

    // -------------------------------------------------------------------------
    // Синхронизация камеры
    // -------------------------------------------------------------------------

    _bindCameraSync() {
      const bind = (source, target) => {
        const camera = source?.camera;
        if (!camera || !camera.changed?.addEventListener) return;
        const previousThreshold = camera.percentageChanged;
        if (typeof previousThreshold === 'number') {
          camera.percentageChanged = Math.min(previousThreshold, 0.001);
        }
        const removeListener = camera.changed.addEventListener(() => {
          if (this._destroyed || this._syncing || this.activeViewer !== source) return;
          this._copyCamera(source, target);
        });
        this._cameraSyncRemovers.push(() => {
          if (typeof removeListener === 'function') removeListener();
          if (typeof previousThreshold === 'number') camera.percentageChanged = previousThreshold;
        });
      };
      bind(this.lightViewer, this.darkViewer);
      bind(this.darkViewer, this.lightViewer);
      this._copyCamera(this.activeViewer, this.activeViewer === this.lightViewer ? this.darkViewer : this.lightViewer);
    }

    _copyCamera(source, target) {
      if (!source?.camera || !target?.camera || this._syncing) return;
      const Cesium = global.Cesium;
      this._syncing = true;
      try {
        const sourceCamera = source.camera;
        target.camera.setView({
          destination: Cesium.Cartesian3.clone(sourceCamera.positionWC),
          orientation: {
            direction: Cesium.Cartesian3.clone(sourceCamera.directionWC),
            up: Cesium.Cartesian3.clone(sourceCamera.upWC)
          }
        });
      } catch (error) {
        console.warn('[MobileGallery] Camera sync failed:', error);
      } finally {
        this._syncing = false;
      }
    }

    _bindController(viewer) {
      const controller = viewer?.scene?.screenSpaceCameraController;
      if (!controller) return;
      this._setControllerEnabled(viewer, this.activeViewer === viewer);
    }

    // -------------------------------------------------------------------------
    // Маркеры / превью
    // -------------------------------------------------------------------------

    _startMarkerLoop() {
      const tick = () => {
        if (this._destroyed) return;
        this._updateMarkersAndPreviews();
        this._markerRaf = requestAnimationFrame(tick);
      };
      this._markerRaf = requestAnimationFrame(tick);
    }

    _updateMarkersAndPreviews() {
      const viewer = this.activeViewer;
      if (!viewer) return;
      const scene = viewer.scene;
      const camera = scene.camera;
      const Cesium = global.Cesium;

      const h = camera.positionCartographic.height;
      const pcfg = this.cfg.previews || {};
      const showH = pcfg.showHeight ?? 53000;
      const hideH = pcfg.hideHeight ?? 56000;

      let shouldShow = this._previewsVisible;
      if (!shouldShow && h < showH) shouldShow = true;
      if (shouldShow && h > hideH) shouldShow = false;

      if (shouldShow !== this._previewsVisible) {
        this._previewsVisible = shouldShow;
        if (shouldShow) this.projects.forEach(p => this._showPreviews(p));
        else this.projects.forEach(p => this._hidePreviews(p));
      }

      if (this._previewsVisible) this._updatePreviewsScale(h);

      for (const project of this.projects) {
        const el = project._domEl;
        if (!el) continue;

        const position = Cesium.Cartesian3.fromDegrees(project.lng, project.lat, 0);
        const occluder = new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, camera.position);
        const isVisible = occluder.isPointVisible(position);

        if (!isVisible) {
          el.classList.add('hidden');
          if (project._previewEls) project._previewEls.forEach(({ wrap }) => wrap.style.display = 'none');
          continue;
        }

        const screenPos = Cesium.SceneTransforms.worldToWindowCoordinates
          ? Cesium.SceneTransforms.worldToWindowCoordinates(scene, position)
          : Cesium.SceneTransforms.wgs84ToWindowCoordinates(scene, position);
        if (!screenPos) {
          el.classList.add('hidden');
          if (project._previewEls) project._previewEls.forEach(({ wrap }) => wrap.style.display = 'none');
          continue;
        }

        el.classList.remove('hidden');
        el.style.left = screenPos.x + 'px';
        el.style.top = (screenPos.y + (pcfg.markerOffsetY ?? -20)) + 'px';

        if (project._previewEls) {
          project._previewEls.forEach(({ wrap }) => {
            wrap.style.display = 'block';
            wrap.style.left = screenPos.x + 'px';
            wrap.style.top = screenPos.y + 'px';
          });
        }
      }
    }

    _createMarkerElement(project) {
      const el = document.createElement('div');
      el.className = 'globe-marker';
      el.setAttribute('data-platform', project.platform || 'default');
      el.textContent = project.name;
      el.style.position = 'absolute';
      el.style.transform = 'translate(-50%, -50%)';
      el.style.display = 'block';

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (project.url) window.open(project.url, '_blank', 'noopener,noreferrer');
      });

      this.galleryContainer.appendChild(el);
      return el;
    }

    _showPreviews(project) {
      if (project._previewEls) return;
      const pcfg = this.cfg.previews || {};
      const images = project.previewImages || [];
      if (!images.length) return;

      const count = Math.min(images.length, pcfg.maxCount ?? 5);
      const els = [];
      const startAngle = pcfg.startAngle ?? (-Math.PI / 2);
      const spread = pcfg.angleSpread ?? (Math.PI * 2);

      for (let i = 0; i < count; i++) {
        const angle = startAngle + (i / count) * spread;
        const wrap = document.createElement('div');
        wrap.className = 'globe-preview-wrap';
        wrap.style.cssText = 'position:absolute;pointer-events:none;opacity:0;transition:opacity 250ms ease;z-index:5;';

        const img = document.createElement('div');
        img.className = 'globe-preview';
        img.style.cssText = `
          position:relative;
          width:${pcfg.sizeFar ?? 30}px;height:${pcfg.sizeFar ?? 30}px;
          border-radius:${pcfg.borderRadius ?? 5}px;
          overflow:hidden;pointer-events:auto;cursor:pointer;
          border:1px solid rgba(255,255,255,0.15);
          transition:border-color 0.2s ease;
        `;

        const inner = document.createElement('img');
        inner.src = images[i];
        inner.alt = project.imageAlts?.[images[i]] ?? '';
        inner.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        img.appendChild(inner);
        wrap.appendChild(img);

        img.addEventListener('click', (e) => {
          e.stopPropagation();
          this._openProjectCarousel(project, this._resolveOriginalIndex(project, i));
        });

        this.galleryContainer.appendChild(wrap);

        const probe = new Image();
        probe.onload = () => {
          if (!wrap.isConnected) return;
          const aspect = probe.naturalWidth / probe.naturalHeight;
          wrap.dataset.aspect = aspect;
        };
        probe.src = images[i];

        els.push({ wrap, img, angle });
      }

      project._previewEls = els;
      requestAnimationFrame(() => {
        els.forEach(({ wrap }) => { wrap.style.opacity = pcfg.opacity ?? 0.9; });
      });
    }

    _hidePreviews(project) {
      if (!project._previewEls) return;
      const els = project._previewEls;
      els.forEach(({ wrap }) => { wrap.style.opacity = 0; });
      setTimeout(() => els.forEach(({ wrap }) => wrap.remove()), 250);
      project._previewEls = null;
    }

    _updatePreviewsScale(camHeight) {
      const pcfg = this.cfg.previews || {};
      const farH = pcfg.showHeight ?? 53000;
      const nearH = pcfg.nearHeight ?? 20;
      let t = farH <= nearH ? 0 : (farH - camHeight) / (farH - nearH);
      t = Math.max(0, Math.min(1, t));
      t = Math.pow(t, pcfg.sizeCurve ?? 6.0);

      const radius = (pcfg.radiusFar ?? 50) + ((pcfg.radiusNear ?? 220) - (pcfg.radiusFar ?? 50)) * t;
      const baseSize = (pcfg.sizeFar ?? 30) + ((pcfg.sizeNear ?? 300) - (pcfg.sizeFar ?? 30)) * t;

      for (const project of this.projects) {
        if (!project._previewEls) continue;
        for (const item of project._previewEls) {
          const { wrap, img, angle } = item;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          wrap.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
          const aspect = parseFloat(wrap.dataset.aspect) || 1;
          let w, h;
          if (aspect >= 1) { w = baseSize; h = baseSize / aspect; }
          else { h = baseSize; w = baseSize * aspect; }
          img.style.width = w + 'px';
          img.style.height = h + 'px';
        }
      }
    }

    _resolveOriginalIndex(project, previewIndex) {
      const previews = project.previewImages || [];
      const originals = project.originalImages || [];
      const previewPath = previews[previewIndex];
      if (!previewPath) return 0;

      let idx = originals.indexOf(previewPath);
      if (idx !== -1) return idx;

      const normalized = previewPath.replace('/preview/', '/');
      idx = originals.indexOf(normalized);
      if (idx !== -1) return idx;

      const filename = previewPath.split('/').pop();
      idx = originals.findIndex(p => p.endsWith('/' + filename) || p === filename);
      if (idx !== -1) return idx;
      return 0;
    }

    _openProjectCarousel(project, imageIndex) {
      const allImages = project.originalImages || [];
      if (!allImages.length) return;

      const alts = project.imageAlts || {};
      const relevantAlts = {};
      for (const path of allImages) {
        if (alts[path]) relevantAlts[path] = alts[path];
      }
      try {
        localStorage.setItem('projectAlts:' + project.url, JSON.stringify(relevantAlts));
      } catch (e) {}

      const params = new URLSearchParams({
        name: project.name,
        url: project.url,
        images: encodeURIComponent(JSON.stringify(allImages)),
        start: imageIndex.toString()
      });
      if (Object.keys(relevantAlts).length > 0 && Object.keys(relevantAlts).length <= 20) {
        params.set('alts', encodeURIComponent(JSON.stringify(relevantAlts)));
      }
      const win = window.open(`project.html?${params.toString()}`, '_blank');
      if (!win) location.href = `project.html?${params.toString()}`;
    }

    _getPlatformFromUrl(url) {
      if (!url) return 'default';
      if (url.includes('behance.net')) return 'behance';
      if (url.includes('youtube.com') || url.includes('youtu.be')) return 'youtube';
      if (url.includes('github.com')) return 'github';
      if (url.includes('instagram.com')) return 'instagram';
      if (url.includes('twitter.com') || url.includes('x.com')) return 'twitter';
      if (url.includes('pinterest.com')) return 'pinterest';
      if (url.includes('dribbble.com')) return 'dribbble';
      if (url.includes('tiktok.com')) return 'tiktok';
      if (url.includes('t.me')) return 'telegram';
      if (url.includes('gmail.com') || url.includes('mailto:')) return 'gmail';
      if (url.includes('kavyar.com')) return 'kavyar';
      if (url.includes('gumroad.com')) return 'gumroad';
      if (url.includes('threads.com')) return 'threads';
      return 'default';
    }

    // -------------------------------------------------------------------------
    // Resize
    // -------------------------------------------------------------------------

    _bindResize() {
      this._resizeHandler = () => this._scheduleResize();
      window.addEventListener('resize', this._resizeHandler, { passive: true });
      if (global.ResizeObserver) {
        this._resizeObserver = new global.ResizeObserver(() => this._scheduleResize());
        this._resizeObserver.observe(this.galleryContainer);
      }
    }

    _scheduleResize() {
      if (this._destroyed || this._resizeRaf) return;
      this._resizeRaf = requestAnimationFrame(() => {
        this._resizeRaf = 0;
        try { this.lightViewer?.resize(); } catch (e) {}
        try { this.darkViewer?.resize(); } catch (e) {}
        if (this._transitionDirection && this._lastMaskDetail) {
          this._updateMask(this._lastMaskDetail);
        } else {
          this._applyStableTheme(this.currentTheme, { emit: false });
        }
      });
    }

    // -------------------------------------------------------------------------
    // Проекты / 3D-модели
    // -------------------------------------------------------------------------

    addProject(projectData) {
      if (!projectData || this._destroyed) return null;
      const { name, url } = projectData;
      const lat = projectData.lat ?? (Math.random() - 0.5) * 120;
      const lng = projectData.lng ?? (Math.random() - 0.5) * 360;

      let finalLat = lat, finalLng = lng;
      const jitter = this.cfg.coordinateJitter;
      if (jitter && jitter.enabled) {
        const radiusKm = jitter.radiusKm || 10;
        const latDeg = 1 / 111.32;
        const cos = Math.max(1e-6, Math.abs(Math.cos(lat * Math.PI / 180)));
        const lngDeg = 1 / (111.32 * cos);
        const angle = Math.random() * Math.PI * 2;
        const radius = Math.sqrt(Math.random()) * radiusKm;
        finalLat += radius * Math.cos(angle) * latDeg;
        finalLng += radius * Math.sin(angle) * lngDeg;
      }

      const platform = this._getPlatformFromUrl(url);
      const project = {
        name, url, platform,
        lat: finalLat, lng: finalLng,
        modelUrl: projectData.modelUrl || null,
        previewImages: projectData.imagesGallery?.length
          ? projectData.imagesGallery
          : (projectData.images || []),
        originalImages: projectData.images || [],
        imageAlts: projectData.imageAlts || {},
        _entityLight: null,
        _entityDark: null,
        _domEl: null,
        _previewEls: null
      };

      if (project.modelUrl) this._create3DModel(project);
      project._domEl = this._createMarkerElement(project);
      this.projects.push(project);
      return project;
    }

    _create3DModel(project) {
      const Cesium = global.Cesium;
      const modelCfg = this.cfg.models || {};
      const path = (modelCfg.basePath || '3d/') + project.modelUrl;
      const height = modelCfg.heightMeters ?? 0;
      const position = Cesium.Cartesian3.fromDegrees(project.lng, project.lat, height);

      const addTo = viewer => viewer.entities.add({
        name: project.name,
        position: Cesium.Cartesian3.clone(position),
        model: {
          uri: path,
          scale: modelCfg.scale ?? 1.0,
          minimumPixelSize: modelCfg.minimumPixelSize ?? 0,
          maximumScale: modelCfg.maximumScale ?? 20000,
          heightReference: Cesium.HeightReference.NONE,
          disableDepthTestDistance: modelCfg.disableDepthTestDistance ? Number.POSITIVE_INFINITY : 0
        }
      });

      project._entityLight = addTo(this.lightViewer);
      project._entityDark = addTo(this.darkViewer);
    }

    // -------------------------------------------------------------------------
    // API
    // -------------------------------------------------------------------------

    setThemeSurface(surface, world) {
      this.themeSurface = surface || null;
      this.world = world || null;

      const reveal = surface?.revealViewport;
      if (reveal && this.planetStack) {
        this.planetStack.appendChild(reveal);
        surface._galleryRevealOverlay = true;
        Object.assign(reveal.style, { zIndex: '1', pointerEvents: 'none' });
        surface._renderGeometry?.();
      }

      if (!this._transitionDirection) {
        this._applyStableTheme(this.currentTheme, { emit: false });
      }
      this._updateNotchVisibility(this.world?.pageProgress ?? 0);
    }

    getActiveViewer() { return this.activeViewer; }

    getState() {
      return {
        theme: this.currentTheme,
        transitionDirection: this._transitionDirection,
        activeViewer: this.activeViewer === this.darkViewer ? 'dark' : 'light',
        projects: this.projects.length,
        globeSwipe: this._globeSwipe,
        globeGestureOwner: this._globeGestureOwner,
        activePointers: this._globePointers.size
      };
    }

    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      this._globePointers?.clear();
      this._globeGestureOwner = null;
      this._globeSwipe = false;

      if (this._markerRaf) cancelAnimationFrame(this._markerRaf);
      if (this._resizeObserver) this._resizeObserver.disconnect();
      if (this._resizeHandler) window.removeEventListener('resize', this._resizeHandler);
      if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf);

      if (this._onGlobePointerDown) {
        document.removeEventListener('pointerdown', this._onGlobePointerDown, true);
      }
      if (this._onGlobePointerUp) {
        window.removeEventListener('pointerup', this._onGlobePointerUp);
        window.removeEventListener('pointercancel', this._onGlobePointerUp);
      }

      this._listeners.forEach(({ target, type, handler }) => target.removeEventListener(type, handler));
      this._listeners.length = 0;
      this._cameraSyncRemovers.forEach(remove => { try { remove(); } catch (e) {} });
      this._cameraSyncRemovers.length = 0;

      this.projects.forEach(p => {
        if (p._domEl) p._domEl.remove();
        if (p._previewEls) p._previewEls.forEach(({ wrap }) => wrap.remove());
      });

      try { this.lightViewer?.destroy(); } catch (e) {}
      try { this.darkViewer?.destroy(); } catch (e) {}
      this.lightViewer = null;
      this.darkViewer = null;
      this.activeViewer = null;

      if (this.galleryContainer) this.galleryContainer.remove();
      this.planetStack = null;
      this.galleryContainer = null;
    }
  }

  global.MobileGallery = MobileGallery;
})(window);