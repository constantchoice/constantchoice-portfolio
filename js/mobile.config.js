/**
 * Mobile config — параметры мобильной версии.
 * Подключать ДО MobileWorld.js / MobileThemeSurface.js / MobileApp.js.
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
  };
})(window);