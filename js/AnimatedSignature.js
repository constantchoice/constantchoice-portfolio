class AnimatedSignature {
    constructor(config = {}) {
        this.config = {
            duration: 7,
            delay: 0.3,
            easing: 'linear',
            fillColor: '#999999',

            // Толщина SVG-обводки в координатах viewBox
            baseWidth: 1,

            // Глобальный множитель толщины
            thicknessScale: 1,

            // Точность предварительной геометрии
            sampleStep: 0.01,
            maxSamples: 10000,

            // Качество Canvas
            maxDpr: 2.5,
            maxCanvasWidth: 900,

            // Исходная кривая
            pathData: '',
            viewBox: {
                x: 0,
                y: 0,
                width: 15.79,
                height: 27.16
            },

            profile: {
                distances: [],
                widths: []
            },

            scale: 1,

            position: {
                top: '41.5%',
                left: '49.334%',
                transform: 'translate(-50%, -50%)',
                width: '80%',
                maxWidth: '900px'
            },

            ...config
        };

        this._cumWeights = null;
        this._totalWeight = 0;

        this.container = null;
        this.canvas = null;
        this.ctx = null;

        this.samples = [];
        this.pathLength = 0;
        this.renderBox = null;

        this.progress = 0;
        this.isAnimating = false;
        this.animationId = null;
    }

    // ========================================================
    // PROFILE INTERPOLATION
    // ========================================================

    static interpolate(xs, ys, x) {
        if (x <= xs[0]) return ys[0];

        const last = xs.length - 1;

        if (x >= xs[last]) return ys[last];

        let low = 0;
        let high = last;

        while (high - low > 1) {
            const mid = (low + high) >> 1;

            if (xs[mid] <= x) {
                low = mid;
            } else {
                high = mid;
            }
        }

        const span = xs[high] - xs[low];

        const t = span > 0
            ? (x - xs[low]) / span
            : 0;

        return ys[low] +
            (ys[high] - ys[low]) * t;
    }


    validateProfile() {

        const decodeHex = (hex, name) => {
            const clean = String(hex || '')
                .replace(/[^0-9a-f]/gi, '');

            if (!clean || clean.length % 2 !== 0) {
                throw new Error(`Invalid HEX: ${name}`);
            }

            let ascii = '';

            for (let i = 0; i < clean.length; i += 2) {
                ascii += String.fromCharCode(
                    parseInt(clean.slice(i, i + 2), 16)
                );
            }

            const values = ascii.trim()
                .split(/\s+/)
                .map(Number);

            if (values.some(v => !Number.isFinite(v))) {
                throw new Error(`Invalid numbers in ${name}`);
            }

            return values;
        };

        let profile = this.config.profile || {};

        // Если массивы не переданы, читаем HEX.
        if (
            !profile.distances?.length ||
            !profile.widths?.length
        ) {
            profile = {
                distances: decodeHex(
                    this.config.distancesHex,
                    'Distances'
                ),
                widths: decodeHex(
                    this.config.widthsHex,
                    'Widths'
                )
            };

            this.config.profile = profile;
        }

        const { distances, widths } = profile;

        if (
            !Array.isArray(distances) ||
            !Array.isArray(widths) ||
            distances.length !== widths.length ||
            distances.length < 2
        ) {
            throw new Error(
                `Invalid Width Profile: ${distances?.length} distances, ` +
                `${widths?.length} widths`
            );
        }

        for (let i = 0; i < distances.length; i++) {
            if (
                !Number.isFinite(distances[i]) ||
                !Number.isFinite(widths[i])
            ) {
                throw new Error('Invalid profile value');
            }

            if (
                i > 0 &&
                distances[i] <= distances[i - 1]
            ) {
                throw new Error('Profile distances are not sorted');
            }
        }

        console.log(
            'Width Profile loaded:',
            distances.length,
            'points'
        );
    }


    // ========================================================
    // PREPARE ORIGINAL BEZIER PATH
    // ========================================================

    prepareGeometry() {
        this.validateProfile();

        const NS = 'http://www.w3.org/2000/svg';

        const vb = this.config.viewBox;

        const svg = document.createElementNS(NS, 'svg');

        svg.setAttribute(
            'viewBox',
            `${vb.x} ${vb.y} ${vb.width} ${vb.height}`
        );

        svg.setAttribute('width', vb.width);
        svg.setAttribute('height', vb.height);

        Object.assign(svg.style, {
            position: 'fixed',
            left: '-100000px',
            top: '0',
            visibility: 'hidden',
            pointerEvents: 'none',
            overflow: 'visible'
        });

        const path = document.createElementNS(NS, 'path');

        path.setAttribute('d', this.config.pathData);

        svg.appendChild(path);
        document.body.appendChild(svg);

        try {
            const total = path.getTotalLength();

            if (!total || !Number.isFinite(total)) {
                throw new Error('Invalid SVG path length');
            }

            const step = Math.max(
                0.001,
                Number(this.config.sampleStep) || 0.01
            );

            const maxSamples = Math.max(
                2,
                Math.floor(this.config.maxSamples)
            );

            const count = Math.min(
                maxSamples,
                Math.max(2, Math.ceil(total / step))
            );

            // Сначала получаем центральную линию.
            // Расстояние между выборками одинаковое.

            const center = [];

            for (let i = 0; i <= count; i++) {
                const distance = total * i / count;

                const point = path.getPointAtLength(distance);

                center.push({
                    x: point.x,
                    y: point.y,
                    t: i / count
                });
            }

            // Вычисляем нормали центральной линии.
            // Используем центральную разность, а не l + 0.01.

            this.samples = center.map((point, i) => {
                const prev = center[Math.max(0, i - 1)];
                const next = center[Math.min(count, i + 1)];

                let tx = next.x - prev.x;
                let ty = next.y - prev.y;

                let len = Math.hypot(tx, ty);

                if (len < 1e-10) {
                    const fallbackPrev =
                        center[Math.max(0, i - 2)];

                    const fallbackNext =
                        center[Math.min(count, i + 2)];

                    tx = fallbackNext.x - fallbackPrev.x;
                    ty = fallbackNext.y - fallbackPrev.y;

                    len = Math.hypot(tx, ty);
                }

                if (len < 1e-10) {
                    throw new Error('Invalid path tangent');
                }

                tx /= len;
                ty /= len;

                return {
                    x: point.x,
                    y: point.y,

                    t: point.t,

                    tx,
                    ty,

                    // Перпендикуляр к траектории
                    nx: -ty,
                    ny: tx,

                    relativeWidth: AnimatedSignature.interpolate(
                        this.config.profile.distances,
                        this.config.profile.widths,
                        point.t
                    ),

                    halfWidth: 0,

                    leftX: 0,
                    leftY: 0,

                    rightX: 0,
                    rightY: 0
                };
            });

            this.pathLength = total;

        } finally {
            svg.remove();
        }

        this.rebuildWidth();
        this.updateRenderBox();

        return this.samples;
    }

    // ========================================================
    // CALCULATE VARIABLE WIDTH
    // ========================================================

    rebuildWidth() {
        const baseWidth = Math.max(
            0,
            Number(this.config.baseWidth) || 0
        );

        const thickness = Math.max(
            0,
            Number(this.config.thicknessScale) || 0
        );

        for (const p of this.samples) {
            // Illustrator Width Profile * global thickness
            const width =
                baseWidth *
                thickness *
                p.relativeWidth;

            const half = width / 2;

            p.halfWidth = half;

            p.leftX = p.x + p.nx * half;
            p.leftY = p.y + p.ny * half;

            p.rightX = p.x - p.nx * half;
            p.rightY = p.y - p.ny * half;
        }
    }

    // ========================================================
    // VIEWBOX AND CANVAS SIZE
    // ========================================================

    updateRenderBox() {
        const vb = this.config.viewBox;

        const maxRelative = Math.max(
            ...this.config.profile.widths
        );

        const maxHalfWidth =
            this.config.baseWidth *
            this.config.thicknessScale *
            maxRelative / 2;

        const zoom = Math.max(
            0.01,
            Number(this.config.scale) || 1
        );

        const cx = vb.x + vb.width / 2;
        const cy = vb.y + vb.height / 2;

        const padding = maxHalfWidth * zoom + 0.15;

        this.renderBox = {
            x: cx - vb.width * zoom / 2 - padding,
            y: cy - vb.height * zoom / 2 - padding,

            width: vb.width * zoom + padding * 2,
            height: vb.height * zoom + padding * 2
        };
    }

    // ========================================================
    // CREATE CANVAS
    // ========================================================

    createCanvas() {
        if (!this.canvas) {
            this.canvas = document.createElement('canvas');

            this.canvas.className =
                'animated-signature-canvas';

            this.canvas.style.display = 'block';
            this.canvas.style.width = '100%';
            this.canvas.style.height = 'auto';

            this.container.innerHTML = '';
            this.container.appendChild(this.canvas);
        }

        const box = this.renderBox;

        const maxWidth = Number(
            this.config.maxCanvasWidth
        ) || 900;

        const cssWidth = Math.max(
            1,
            Math.min(
                this.container.clientWidth || maxWidth,
                maxWidth
            )
        );

        const dpr = Math.min(
            window.devicePixelRatio || 1,
            Number(this.config.maxDpr) || 2.5
        );

        const pixelWidth = Math.round(cssWidth * dpr);

        const pixelHeight = Math.round(
            pixelWidth * box.height / box.width
        );

        this.canvas.width = pixelWidth;
        this.canvas.height = pixelHeight;

        this.ctx = this.canvas.getContext('2d');

        if (!this.ctx) {
            throw new Error('Canvas context unavailable');
        }
    }

    // ========================================================
    // BUILD ONE CONTINUOUS VARIABLE-WIDTH SHAPE
    // ========================================================

    buildPrefix(progress) {
        const samples = this.samples;

        const count = samples.length - 1;

        if (count < 1 || progress <= 0) {
            return false;
        }

        progress = Math.max(0, Math.min(1, progress));

        // ОДНА точка движения.
        // Никакого движения с двух сторон.

        const position = progress * count;

        const index = Math.min(
            count - 1,
            Math.floor(position)
        );

        const t = position - index;

        const a = samples[index];
        const b = samples[index + 1];

        // Текущая позиция кончика пера.
        const hx = a.x + (b.x - a.x) * t;
        const hy = a.y + (b.y - a.y) * t;

        // Интерполируем направление касательной.
        let tx = a.tx + (b.tx - a.tx) * t;
        let ty = a.ty + (b.ty - a.ty) * t;

        const tangentLength = Math.hypot(tx, ty) || 1;

        tx /= tangentLength;
        ty /= tangentLength;

        const nx = -ty;
        const ny = tx;

        const halfWidth =
            a.halfWidth +
            (b.halfWidth - a.halfWidth) * t;

        // Левая и правая стороны текущего сечения.
        const leftX = hx + nx * halfWidth;
        const leftY = hy + ny * halfWidth;

        const rightX = hx - nx * halfWidth;
        const rightY = hy - ny * halfWidth;

        const ctx = this.ctx;

        ctx.beginPath();

        // Начинаем строго с начала центральной линии.
        ctx.moveTo(
            samples[0].leftX,
            samples[0].leftY
        );

        // Рисуем только уже пройденную левую сторону.
        for (let i = 1; i <= index; i++) {
            ctx.lineTo(
                samples[i].leftX,
                samples[i].leftY
            );
        }

        ctx.lineTo(leftX, leftY);

        // Закруглённый кончик пера.
        // Проходим по передней полуокружности.

        const CAP_STEPS = 16;

        for (let i = 1; i <= CAP_STEPS; i++) {
            const angle = Math.PI * i / CAP_STEPS;

            const nx2 = nx * Math.cos(angle) +
                        tx * Math.sin(angle);

            const ny2 = ny * Math.cos(angle) +
                        ty * Math.sin(angle);

            ctx.lineTo(
                hx + nx2 * halfWidth,
                hy + ny2 * halfWidth
            );
        }

        // Возвращаемся по правой стороне.
        // Это обратная сторона ТОГО ЖЕ контура,
        // а не второй проход анимации.

        for (let i = index; i >= 0; i--) {
            ctx.lineTo(
                samples[i].rightX,
                samples[i].rightY
            );
        }

        // Закругление начального участка.
        const start = samples[0];

        const startRadius = start.halfWidth;

        for (let i = 1; i <= CAP_STEPS; i++) {
            const angle =
                Math.PI +
                Math.PI * i / CAP_STEPS;

            const nx2 =
                start.nx * Math.cos(angle) +
                start.tx * Math.sin(angle);

            const ny2 =
                start.ny * Math.cos(angle) +
                start.ty * Math.sin(angle);

            ctx.lineTo(
                start.x + nx2 * startRadius,
                start.y + ny2 * startRadius
            );
        }

        ctx.closePath();

        return true;
    }

    // ========================================================
    // DRAW
    // ========================================================

    draw(progress) {
        if (!this.ctx) return;

        const ctx = this.ctx;
        const canvas = this.canvas;
        const box = this.renderBox;

        // Чистим предыдущий кадр.
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        ctx.clearRect(
            0,
            0,
            canvas.width,
            canvas.height
        );

        // Переводим координаты SVG в пиксели Canvas.
        const sx = canvas.width / box.width;
        const sy = canvas.height / box.height;

        ctx.setTransform(
            sx,
            0,
            0,
            sy,
            -box.x * sx,
            -box.y * sy
        );

        // Масштаб относительно центра viewBox.
        const vb = this.config.viewBox;

        const cx = vb.x + vb.width / 2;
        const cy = vb.y + vb.height / 2;

        const zoom = Number(this.config.scale) || 1;

        ctx.translate(cx, cy);
        ctx.scale(zoom, zoom);
        ctx.translate(-cx, -cy);

        ctx.fillStyle = this.config.fillColor;

        if (this.buildPrefix(progress)) {
            ctx.fill('nonzero');
        }
    }

    // ========================================================
    // EASING
    // ========================================================

    ease(progress) {
        if (!this.samples || this.samples.length < 2) return progress;

        if (!this._cumWeights) {
            const n = this.samples.length;
            const cum = new Float64Array(n);
            let sum = 0;

            for (let i = 0; i < n; i++) {
                const thick = Math.max(0.01, this.samples[i].halfWidth * 2);
                sum += thick;
                cum[i] = sum;
            }

            this._cumWeights = cum;
            this._totalWeight = sum;
        }

        const target = Math.max(0, Math.min(1, progress)) * this._totalWeight;
        const cum = this._cumWeights;
        const n = cum.length;

        let lo = 0, hi = n - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (cum[mid] <= target) lo = mid; else hi = mid;
        }

        const span = cum[hi] - cum[lo];
        const localT = span > 0 ? (target - cum[lo]) / span : 0;

        return (lo + localT) / (n - 1);
    }

    // ========================================================
    // START ANIMATION
    // ========================================================

    start(container, onComplete = null) {
        this.stop();

        this.container = container || this.container;

        if (!this.container) {
            throw new Error('Container not specified');
        }

        const pos = this.config.position;

        Object.assign(this.container.style, {
            position: 'absolute',
            top: pos.top,
            left: pos.left,
            transform: pos.transform,
            width: pos.width,
            maxWidth: pos.maxWidth,
            height: 'auto',
            pointerEvents: 'none',
            zIndex: '10'
        });

        this.prepareGeometry();

        this.createCanvas();

        this.progress = 0;
        this.draw(0);

        const duration =
            Math.max(0, this.config.duration * 1000);

        const delay =
            Math.max(0, this.config.delay * 1000);

        const startTime = performance.now() + delay;

        this.isAnimating = true;

        if (duration === 0 && delay === 0) {
            this.progress = 1;
            this.draw(1);
            this.isAnimating = false;

            if (onComplete) onComplete();

            return this;
        }

        const animate = now => {
            if (!this.isAnimating) return;

            const elapsed = now - startTime;

            const raw = duration === 0
                ? (elapsed >= 0 ? 1 : 0)
                : Math.max(
                    0,
                    Math.min(1, elapsed / duration)
                );

            this.progress = this.ease(raw);

            this.draw(this.progress);

            if (raw >= 1) {
                this.isAnimating = false;
                this.animationId = null;

                if (onComplete) onComplete();

                return;
            }

            this.animationId =
                requestAnimationFrame(animate);
        };

        this.animationId =
            requestAnimationFrame(animate);

        return this;
    }

    // ========================================================
    // CHANGE THICKNESS WITHOUT RESTARTING
    // ========================================================

    setThickness(value) {
        value = Number(value);

        if (!Number.isFinite(value) || value < 0) {
            throw new Error('Invalid thickness');
        }

        this.config.thicknessScale = value;

        this.rebuildWidth();
        this.updateRenderBox();

        if (this.canvas) {
            this.createCanvas();
            this.draw(this.progress);
        }

        return this;
    }

    setBaseWidth(value) {
        value = Number(value);

        if (!Number.isFinite(value) || value < 0) {
            throw new Error('Invalid base width');
        }

        this.config.baseWidth = value;

        this.rebuildWidth();
        this.updateRenderBox();

        if (this.canvas) {
            this.createCanvas();
            this.draw(this.progress);
        }

        return this;
    }

    // ========================================================
    // STOP / RESET
    // ========================================================

    stop() {
        this.isAnimating = false;

        if (this.animationId !== null) {
            cancelAnimationFrame(this.animationId);
        }

        this.animationId = null;

        return this;
    }

    reset() {
        this.stop();

        if (this.container) {
            this.container.innerHTML = '';
        }

        this.canvas = null;
        this.ctx = null;
        this.samples = [];
        this.progress = 0;
        this.pathLength = 0;

        return this;
    }
}


// ============================================================
// REAL ILLUSTRATOR WIDTH PROFILE
// collection7 / Профиль ширины1
// Decoded from your VariableWidthProfiles file.
// 115 distances + 115 width values.
// ============================================================

const PROFILE_DISTANCES = [
    0, 0.035374, 0.107702, 0.227920,
    0.232510, 0.236539, 0.242025, 0.249600,
    0.271216, 0.280064, 0.289787, 0.292948,
    0.296430, 0.315182, 0.318261, 0.320625,
    0.327456, 0.332230, 0.338445, 0.356062,
    0.358213, 0.361017, 0.368294, 0.370330,
    0.378466, 0.379341, 0.384800, 0.388049,
    0.392897, 0.409317, 0.412581, 0.415747,
    0.422398, 0.424382, 0.428251, 0.432203,
    0.434022, 0.437845, 0.458980, 0.462069,
    0.465284, 0.476656, 0.478694, 0.497568,
    0.500465, 0.503020, 0.507341, 0.523968,
    0.540127, 0.543852, 0.549184, 0.566547,
    0.569175, 0.572805, 0.592187, 0.594553,
    0.596826, 0.598620, 0.601497, 0.611796,
    0.618326, 0.625008, 0.635441, 0.637847,
    0.641096, 0.646942, 0.650804, 0.661538,
    0.664238, 0.712292, 0.716407, 0.721522,
    0.722572, 0.725841, 0.755480, 0.758574,
    0.763223, 0.783283, 0.786345, 0.789477,
    0.803166, 0.807212, 0.811509, 0.829019,
    0.832026, 0.835898, 0.851288, 0.854636,
    0.857539, 0.864954, 0.870510, 0.877010,
    0.880857, 0.882922, 0.891325, 0.898615,
    0.906446, 0.911584, 0.914890, 0.920024,
    0.922825, 0.938389, 0.943312, 0.945674,
    0.951022, 0.954185, 0.957701, 0.960677,
    0.964686, 0.970227, 0.972532, 0.975910,
    0.997552, 0.997975, 1
];

const PROFILE_WIDTHS = [
    0, 0.868913, 0.930454, 0.797964,
    0.902587, 0.894463, 0.917570, 0.778760,
    0.939409, 0.760360, 0.775247, 1,
    0.756029, 0.730708, 0.949562, 0.840295,
    0.823087, 0.938590, 0.724401, 0.808354,
    0.857068, 0.789893, 0.817904, 0.521995,
    0.510034, 0.775856, 0.799029, 0.966708,
    0.779316, 0.695830, 0.881862, 0.797131,
    0.817552, 0.563303, 0.530852, 0.893912,
    0.979268, 0.821693, 0.818003, 0.922755,
    0.754311, 0.737136, 0.479745, 0.506490,
    0.798926, 0.902018, 0.771535, 0.770187,
    0.806749, 0.939354, 0.814312, 0.769559,
    0.948731, 0.774725, 0.722587, 0.878593,
    0.812207, 0.917002, 0.771128, 0.838114,
    0.879530, 0.730148, 0.751061, 0.873195,
    0.835939, 0.669616, 0.499174, 0.500491,
    0.753969, 0.762742, 0.506329, 0.780626,
    0.934863, 0.793062, 0.801264, 0.983619,
    0.838515, 0.779101, 0.831829, 0.711610,
    0.923279, 0.961797, 0.784696, 0.895957,
    0.941185, 0.764133, 0.775329, 0.903641,
    0.827818, 0.850224, 0.431022, 0.442754,
    0.820205, 0.973235, 0.826207, 0.630526,
    0.485377, 0.851865, 0.956074, 0.873663,
    0.795355, 0.792355, 0.899986, 0.800916,
    0.486844, 0.453787, 0.747842, 0.901587,
    0.725033, 0.807018, 0.959271, 0.826114,
    0.747995, 0.728862, 0
];


// ============================================================
// SIGNATURE INITIALIZATION
// ============================================================

async function initSignature() {
    if (window.signature) {
        const container = document.querySelector('#page1 .page-content');
        if (container) {
            let sigContainer = container.querySelector('.signature-container');
            if (!sigContainer) {
                sigContainer = document.createElement('div');
                sigContainer.className = 'signature-container';
                container.appendChild(sigContainer);
            }

            const s = window.signature;
            if (s.canvas && !sigContainer.contains(s.canvas)) {
                sigContainer.innerHTML = '';
                sigContainer.appendChild(s.canvas);
                s.container = sigContainer;

                s.draw(s.progress);
            }
        }
        return;
    }

    const container = document.querySelector(
        '#page1 .page-content'
    );

    if (!container) return;

    const signatureContainer =
        document.createElement('div');

    signatureContainer.className = 'signature-container';

    container.appendChild(signatureContainer);

    const signature = new AnimatedSignature({

        duration: 7,
        delay: 0.3,

        easing: 'linear',

        fillColor: '#999999',

        // Базовая толщина
        baseWidth: 1,

        // Общий коэффициент толщины
        thicknessScale: 1,

        // Точность: меньше число = плавнее контур
        sampleStep: 0.01,
        maxSamples: 10000,

        maxDpr: 2.5,
        maxCanvasWidth: 900,

        scale: 1,

        pathData:
            '',

        viewBox: {
            x: 0,
            y: 0,
            width: 15.79,
            height: 27.16
        },

        // ТВОЙ ПРОФИЛЬ ILLUSTRATOR
        profile: {
            distances: PROFILE_DISTANCES,
            widths: PROFILE_WIDTHS
        },

        position: {
            top: '41.5%',
            left: '49.334%',
            transform: 'translate(-50%, -50%)',
            width: '80%',
            maxWidth: '900px'
        }
    });

    window.signature = signature;

    try {
        signature.start(
            signatureContainer,
            () => {
                console.log('Signature animation complete');
            }
        );
    } catch (error) {
        console.error(
            'Signature initialization error:',
            error
        );
    }
}
