/**
 * Mobile config — параметры мобильной версии.
 */
(function (global) {
  'use strict';

  global.MOBILE_CONFIG = {
    // --- Чёлка / тематическая плашка ---
    NOTCH: {
      minSpan: 0.2,
      maxSpan: 0.8,
      notchDepth: 50,
      notchRadius: 50,
      hitHeight: 50,
      commitThreshold: 0.27,
      minDuration: 170,
      maxDuration: 390,
    },

    // --- Сцена ---
    WORLD: {
      order: ['page4', 'page1', 'page2', 'page3'],
      startPageId: 'page1',
      slop: 8,
      axisDominance: 1.18,
      pageDistanceRatio: 0.16,
      pageVelocityThreshold: 0.42,
      minSnapMs: 190,
      maxSnapMs: 360,
    },

    NOTCH: {
        minSpan: 0.2,
        maxSpan: 0.8,
        notchDepth: 50,
        notchRadius: 50,
        hitHeight: 50,
        commitThreshold: 0.27,
        minDuration: 170,
        maxDuration: 390,

        // Форма плашки (команды SVG path). Переменные: w, h, nw, depth, r, xL, y0, y1, y2.
        platePath: [
            'M 0 y0',
            'H w',
            'V y2-r',
            'Q w y2 w y2',
            'H xL+r',
            'Q xL y2 xL y2-r',
            'Q xL y1 xL-r y1',
            'V y1',
            'H 0',
            'Z',
        ],
    },
    GALLERY: {
    // Два Viewer: light / dark. Конфиги 1:1 из ProjectGallery.config.
    // Позже (оптимизация) сюда можно добавить resolutionScale, DPR, msaa и т.д.
    light: {
        backgroundColor: Cesium.Color.WHITE,
        skyBox: false,
        skyAtmosphere: false,
        webglAlpha: false,
        imagery: { brightness: 1.05, contrast: 1.0, gamma: 1.0, hue: 0.0, saturation: 1.0 },
        cssFilter: { enabled: true, brightness: 1.05, contrast: 1.0, saturate: 1.0, hueRotate: 0, sepia: 0, grayscale: 0, invert: 0 },
        atmosphere: { hueShift: 0.0, saturationShift: -0.1, brightnessShift: 0.05 },
        postProcess: {
        bloom: { enabled: true, contrast: 204.0, brightness: -0.49, glowOnly: false },
        tonemapper: null,
        exposure: 1.0,
        },
        antialiasing: { msaaSamples: 4, fxaa: true, resolutionScale: 1.0 },
    },
    dark: {
        backgroundColor: Cesium.Color.TRANSPARENT,
        skyBox: false,
        skyAtmosphere: true,
        webglAlpha: true,
        imagery: { brightness: 0.95, contrast: 1.0, gamma: 1.0, hue: 0.0, saturation: 1.0 },
        cssFilter: { enabled: true, brightness: 1.05, contrast: 1.0, saturate: 0.84, hueRotate: -5, sepia: 0, grayscale: 0, invert: 0 },
        atmosphere: { hueShift: 0.0, saturationShift: -0.15, brightnessShift: 0.0 },
        postProcess: {
        bloom: { enabled: false, contrast: 100.0, brightness: -0.3, glowOnly: false },
        tonemapper: null,
        exposure: 1.0,
        },
        antialiasing: { msaaSamples: 4, fxaa: true, resolutionScale: 1.0 },
    },

    // Камера (общая для обоих Viewer)
    initialCamera: { lat: 20, lng: 0, height: 25000000 },
    camera: {
        minZoomDistance: 1000,
        maxZoomDistance: 30000000,
        inertiaZoom: 0.8,
        inertiaSpin: 0.9,
        inertiaTranslate: 0.9,
        zoomFactor: 1.0,
    },

    // 3D-модели (если modelUrl у проекта)
    models: {
        basePath: '3d/',
        heightMeters: 1000000,
        scale: 1000000000.0,
        minimumPixelSize: 0,
        maximumScale: 20000000,
        disableDepthTestDistance: true,
        rotationSpeed: 5,
    },

    // Превью
    previews: {
        enabled: true,
        showHeight: 53000,
        hideHeight: 56000,
        markerOffsetY: -20,
        sizeFar: 30,
        sizeNear: 300,
        nearHeight: 20,
        sizeCurve: 6.0,
        radiusFar: 50,
        radiusNear: 220,
        maxCount: 5,
        angleSpread: Math.PI * 2,
        startAngle: -Math.PI / 2,
        opacity: 0.9,
        borderRadius: 5,
        transitionMs: 250,
        hoverBorderColor: 'rgba(255, 255, 255, 0.6)',
    },

    // Автовращение (как на десктопе)
    autoRotate: {
        enabled: true,
        speed: 0.5,
        idleDelay: 10000,
        fadeInDuration: 5000,
        fadeOutDuration: 4000,
        minHeight: 1000000,
        maxHeight: 5000000,
    },

    // Разброс координат
    coordinateJitter: { enabled: true, radiusKm: 10 },
    }
  };
})(window);