/**
 * MobileGallery — два синхронизированных Cesium Viewer (light / dark)
 * для мобильной Gallery.
 *
 * Ключевое отличие: clip-path вешается на ВЕСЬ host Viewer'а, а не только
 * на canvas. Поэтому маска плашки раскрывает весь WebGL-слой с его shader /
 * post-process настройками и не зависит от внутренней DOM-структуры Cesium.
 *
 * Контракт с MobileThemeSurface оставлен прежним:
 *   - событие mobile:themeprogress с detail { front, direction }
 *   - методы _viewportHeight() и _platePath(offset)
 *   - опции options.notchDepth и элемент notchPath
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

    this._transitionDirection = null;
    this._lastMaskDetail = null;

    this._build();
    this._bindMask();
    this._bindResize();

    console.log('[MobileGallery] init, theme =', this.currentTheme);
  }

  _readDomTheme() {
    return document.body.classList.contains('dark-theme') ? 'dark' : 'light';
  }

  _build() {
    // Внешний контейнер галереи.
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

    // Отдельный стек только для двух планет.
    // Внешние HTML-маркеры добавляются прямо в galleryContainer и остаются выше.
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

    // Проекты и модели создаются сразу в обоих Viewer.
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
    const aa = themeCfg.antialiasing || {
      msaaSamples: 4,
      fxaa: true,
      resolutionScale: 1.0
    };

    const viewer = new Cesium.Viewer(host, {
      geocoder: false,
      baseLayerPicker: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      animation: false,
      timeline: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      skyBox: themeCfg.skyBox,
      orderIndependentTranslucency: false,
      contextOptions: {
        webgl: {
          alpha: themeCfg.webglAlpha ?? true,
          antialias: true
        },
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

    // Делаем корневые DOM-узлы Cesium строго полноразмерными.
    const viewerRoot = host.querySelector('.cesium-viewer');
    if (viewerRoot) {
      Object.assign(viewerRoot.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%'
      });
    }

    const scene = viewer.scene;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = themeCfg.skyAtmosphere;
    scene.backgroundColor = themeCfg.backgroundColor || Cesium.Color.TRANSPARENT;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.highDynamicRange = false;

    // Настройки imagery для конкретной темы.
    if (themeCfg.imagery) {
      const layer = viewer.imageryLayers.get(0);
      if (layer) {
        const imagery = themeCfg.imagery;
        if (imagery.brightness !== undefined) layer.brightness = imagery.brightness;
        if (imagery.contrast !== undefined) layer.contrast = imagery.contrast;
        if (imagery.gamma !== undefined) layer.gamma = imagery.gamma;
        if (imagery.hue !== undefined) layer.hue = imagery.hue;
        if (imagery.saturation !== undefined) layer.saturation = imagery.saturation;
      }
    }

    // Атмосферные параметры.
    if (themeCfg.atmosphere && scene.atmosphere) {
      const atmosphere = themeCfg.atmosphere;
      if (atmosphere.hueShift !== undefined) {
        scene.atmosphere.hueShift = atmosphere.hueShift;
      }
      if (atmosphere.saturationShift !== undefined) {
        scene.atmosphere.saturationShift = atmosphere.saturationShift;
      }
      if (atmosphere.brightnessShift !== undefined) {
        scene.atmosphere.brightnessShift = atmosphere.brightnessShift;
      }
    }

    // Post-process. У каждого Viewer свой набор стадий и собственные uniforms.
    if (themeCfg.postProcess) {
      const pp = themeCfg.postProcess;
      if (pp.bloom && pp.bloom.enabled) {
        const bloom = scene.postProcessStages.bloom;
        bloom.enabled = true;
        if (pp.bloom.contrast !== undefined) {
          bloom.uniforms.contrast = pp.bloom.contrast;
        }
        if (pp.bloom.brightness !== undefined) {
          bloom.uniforms.brightness = pp.bloom.brightness;
        }
        if (pp.bloom.glowOnly !== undefined) {
          bloom.uniforms.glowOnly = pp.bloom.glowOnly;
        }
      }

      // Оставлено совместимым с существующей конфигурацией проекта.
      // Если в проекте exposure реализован отдельным PostProcessStage,
      // его конфигурация продолжит применяться здесь.
      if (pp.exposure !== undefined && pp.exposure !== 1.0) {
        const exposureStage = scene.postProcessStages.exposure;
        if (exposureStage && exposureStage.uniforms) {
          exposureStage.uniforms.exposure = pp.exposure;
        }
      }
    }

    // CSS-фильтр применяется ко всему canvas данного Viewer.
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

    // Одинаковая геометрия камеры для обоих Viewer.
    const cameraCfg = this.cfg.camera || {};
    const controller = scene.screenSpaceCameraController;
    controller.minimumZoomDistance = cameraCfg.minZoomDistance ?? 1000;
    controller.maximumZoomDistance = cameraCfg.maxZoomDistance ?? 30000000;
    controller.inertiaZoom = cameraCfg.inertiaZoom ?? 0.8;
    controller.inertiaSpin = cameraCfg.inertiaSpin ?? 0.9;
    controller.inertiaTranslate = cameraCfg.inertiaTranslate ?? 0.9;

    const initial = this.cfg.initialCamera || {
      lat: 20,
      lng: 0,
      height: 25000000
    };
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(
        initial.lng,
        initial.lat,
        initial.height
      )
    });

    // Два пальца — zoom, один — вращение. Остальные жесты выключены.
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
  // Маска / переход темы
  // -------------------------------------------------------------------------

  _bindMask() {
    // MobileWorld.container — это .pages-container. Именно на нём
    // MobileThemeSurface отправляет themeprogress / themechange / themecancel.
    this._eventTarget = this.world?.container || document.querySelector('.pages-container') || this.container;

    this._listen(this._eventTarget, 'mobile:themeprogress', event => {
      this._updateMask(event.detail);
    });

    this._listen(this._eventTarget, 'mobile:pageprogress', event => {
      this._updateNotchVisibility(event.detail?.pageProgress);
    });

    this._listen(this._eventTarget, 'mobile:pagechange', event => {
      this._updateNotchVisibility(event.detail?.pageProgress);
    });

    // Surface сообщает commit синхронно с изменением body-класса — это
    // позволяет переключить Viewer в том же кадре, без однокадровой щели.
    this._listen(this._eventTarget, 'mobile:themecommit', event => {
      const theme = event.detail?.theme || this._readDomTheme();
      this._applyStableTheme(theme);
      this._updateNotchVisibility(event.detail?.pageProgress ?? this.world?.pageProgress ?? 0);
    });

    // Финальное событие оставляем как fallback / синхронизацию сторонних вызовов.
    this._listen(this._eventTarget, 'mobile:themechange', event => {
      const theme = event.detail?.theme || this._readDomTheme();
      this._applyStableTheme(theme);
      this._updateNotchVisibility(event.detail?.pageProgress ?? this.world?.pageProgress ?? 0);
    });

    this._listen(this._eventTarget, 'mobile:themecancel', event => {
      const theme = event.detail?.theme || this.currentTheme;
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
    // Gallery = индекс 2 в ORDER ['page4', 'page1', 'page2', 'page3'].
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

      // Для Gallery — свой стек планет.
      let targetParent = ts.notchLayer;

      if (inGallery) {
          targetParent = this.planetStack;
      }

      // Для главной и About — локальный стек страницы.
      else if (pageId === 'page1' || pageId === 'page3') {
          targetParent = document.getElementById(pageId);
      }

      if (targetParent && reveal.parentNode !== targetParent) {
          targetParent.appendChild(reveal);
      }

      ts._galleryRevealOverlay = inGallery;
      ts._pageRevealOverlay = !inGallery &&
          (pageId === 'page1' || pageId === 'page3');

      Object.assign(reveal.style, {
          zIndex: '1',
          pointerEvents: 'none'
      });

      if (ts._pageRevealOverlay) {
          reveal.style.position = 'absolute';
      }

      ts._renderGeometry?.();

      if (!ts.isDragging && !ts.isAnimating) {
          ts.notchPath.style.opacity = '1';
      }
  }

  _updateMask(detail) {
      if (this._destroyed || !detail || !this.themeSurface) return;

      const direction = detail.direction;
      const front = Number(detail.front);

      if (
          (direction !== 'down' && direction !== 'up') ||
          !Number.isFinite(front)
      ) return;

      const surface = this.themeSurface;
      const height = surface._viewportHeight();
      const depth = surface.options.notchDepth;

      const offset = direction === 'down'
          ? (-height + front)
          : (-depth - front);

      const pathData = surface._platePath(offset);
      if (!pathData) return;

      this._transitionDirection = direction;
      this._lastMaskDetail = { ...detail, front, direction };

      // В обоих направлениях маскируем ТОЛЬКО тёмную планету.
      // При движении вниз она раскрывается.
      // При движении вверх она скрывается.
      this._showPlateTransitionLayers(pathData, direction);
  }

  _showPlateTransitionLayers(pathData, direction) {
      [this.lightHost, this.darkHost].forEach(host => {
          host.style.display = 'block';
          host.style.visibility = 'visible';
          host.style.opacity = '1';
          host.style.pointerEvents = 'none';
      });

      // 0 — светлая планета
      this.lightHost.style.zIndex = '0';
      this._setHostClip(this.lightHost, '');

      // 1 — движущаяся плашка
      const reveal = this.themeSurface?.revealViewport;

      if (reveal) {
          reveal.style.zIndex = '1';
          reveal.style.pointerEvents = 'none';
      }

      // 2 — тёмная планета, ВСЕГДА выше плашки
      this.darkHost.style.zIndex = '2';
      this._setHostClip(this.darkHost, pathData);

      // Управление камерой остаётся у исходной темы
      this._setActiveViewer(
          direction === 'down'
              ? this.lightViewer
              : this.darkViewer
      );
  }

  _setHostClip(host, pathData) {
    if (!host) return;

    if (pathData) {
      // Клипуем весь DOM-host, а не только canvas: так в переход входят
      // весь WebGL output и post-process Cesium, а не отдельный кусок canvas.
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

      // Фиксированный порядок слоёв во всех состояниях.
      this.lightHost.style.zIndex = '0';

      if (this.themeSurface?.revealViewport) {
          this.themeSurface.revealViewport.style.zIndex = '1';
      }

      this.darkHost.style.zIndex = '2';

      [this.lightHost, this.darkHost].forEach(host => {
          host.style.display = 'block';
          host.style.visibility = 'visible';
          host.style.pointerEvents = 'none';
          host.style.opacity = '1';
      });

      if (nextTheme === 'dark') {
          // Тёмная планета полностью видима и находится сверху.
          this.darkHost.style.opacity = '1';
          this._setHostClip(this.darkHost, '');
          this.darkHost.style.pointerEvents = 'auto';

          // Светлая остаётся под ней, но не видна.
          this.lightHost.style.opacity = '0';
          this._setHostClip(this.lightHost, '');

          this._setActiveViewer(this.darkViewer);

      } else {
          // Светлая планета находится внизу.
          this.lightHost.style.opacity = '1';
          this._setHostClip(this.lightHost, '');
          this.lightHost.style.pointerEvents = 'auto';

          // Тёмная видна только в форме статичной чёлки.
          const notchPath = this._getHiddenPlatePath();

          this.darkHost.style.opacity = notchPath ? '1' : '0';
          this._setHostClip(this.darkHost, notchPath);

          this._setActiveViewer(this.lightViewer);
      }

      if (options.emit !== false && previousTheme !== nextTheme) {
          this.galleryContainer.dispatchEvent(
              new CustomEvent('mg:themechange', {
                  detail: { theme: nextTheme }
              })
          );

          console.log('[MobileGallery] theme →', nextTheme);
      }
  }

  _getHiddenPlatePath() {
    const surface = this.themeSurface;
    if (!surface || typeof surface._platePath !== 'function') return '';

    // Светлая тема: плашка находится над viewport; остаётся только верхний notch.
    const height = surface._viewportHeight?.() ?? window.innerHeight;
    try {
      return surface._platePath(-height) || '';
    } catch (error) {
      console.warn('[MobileGallery] Cannot build initial mask path:', error);
      return '';
    }
  }

  _setActiveViewer(viewer) {
    if (!viewer) return;
    const changed = this.activeViewer !== viewer;
    this.activeViewer = viewer;

    this._setControllerEnabled(this.lightViewer, viewer === this.lightViewer);
    this._setControllerEnabled(this.darkViewer, viewer === this.darkViewer);

    // При реальной смене источника ввода переносим его pose во второй Viewer.
    // Не вызываем setView на каждом mobile:themeprogress-кадре.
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

    // На телефоне оставляем только вращение одним пальцем и pinch zoom.
    controller.enableTranslate = false;
    controller.enableTilt = false;
    controller.enableLook = false;
  }

  // -------------------------------------------------------------------------
  // Синхронизация камеры
  // -------------------------------------------------------------------------

  _bindCameraSync() {
    const bind = (source, target) => {
      const camera = source?.camera;
      if (!camera || !camera.changed?.addEventListener) return;

      // Малый порог нужен, чтобы второй Viewer не отставал при медленном drag.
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
        if (typeof previousThreshold === 'number') {
          camera.percentageChanged = previousThreshold;
        }
      });
    };

    bind(this.lightViewer, this.darkViewer);
    bind(this.darkViewer, this.lightViewer);

    // Первичная синхронизация после создания обоих Viewer.
    this._copyCamera(this.activeViewer, this.activeViewer === this.lightViewer
      ? this.darkViewer
      : this.lightViewer);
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
      try { this.lightViewer?.resize(); } catch (error) {}
      try { this.darkViewer?.resize(); } catch (error) {}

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

    let finalLat = lat;
    let finalLng = lng;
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

    const project = {
      name,
      url,
      lat: finalLat,
      lng: finalLng,
      modelUrl: projectData.modelUrl || null,
      previewImages: projectData.imagesGallery?.length
        ? projectData.imagesGallery
        : (projectData.images || []),
      originalImages: projectData.images || [],
      imageAlts: projectData.imageAlts || {},
      _entityLight: null,
      _entityDark: null
    };

    if (project.modelUrl) this._create3DModel(project);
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
        disableDepthTestDistance: modelCfg.disableDepthTestDistance
          ? Number.POSITIVE_INFINITY
          : 0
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

      // Перемещаем движущуюся плашку в стек двух планет.
      const reveal = surface?.revealViewport;

      // Перемещаем статичную чёлку в тот же стек планет.

      if (reveal && this.planetStack) {
          this.planetStack.appendChild(reveal);

          surface._galleryRevealOverlay = true;

          Object.assign(reveal.style, {
              zIndex: '1',
              pointerEvents: 'none'
          });

          surface._renderGeometry?.();
      }

      if (!this._transitionDirection) {
          this._applyStableTheme(this.currentTheme, { emit: false });
      }

      this._updateNotchVisibility(this.world?.pageProgress ?? 0);
  }
  
  getActiveViewer() {
    return this.activeViewer;
  }

  getState() {
    return {
      theme: this.currentTheme,
      transitionDirection: this._transitionDirection,
      activeViewer: this.activeViewer === this.darkViewer ? 'dark' : 'light',
      projects: this.projects.length
    };
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
    }

    if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf);

    this._listeners.forEach(({ target, type, handler }) => {
      target.removeEventListener(type, handler);
    });
    this._listeners.length = 0;

    this._cameraSyncRemovers.forEach(remove => {
      try { remove(); } catch (error) {}
    });
    this._cameraSyncRemovers.length = 0;

    try { this.lightViewer?.destroy(); } catch (error) {}
    try { this.darkViewer?.destroy(); } catch (error) {}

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
