// map.js: схематична мапа України на SVG (без зовнішніх бібліотек)
const MAP = { lonMin: 21.5, latMax: 52.6, scale: 60, kx: 0.66, W: 760, H: 510 };
const UA_OUTLINE = [
    [22.15, 48.40], [22.55, 49.05], [22.70, 49.55], [23.55, 50.40], [24.10, 50.85], [23.60, 51.55],
    [24.10, 51.65], [25.50, 51.95], [27.00, 51.80], [28.00, 51.60], [29.20, 51.40], [30.30, 51.45],
    [31.70, 52.10], [32.60, 52.30], [33.50, 52.35], [34.40, 51.80], [35.30, 51.05], [35.90, 50.45],
    [36.70, 50.25], [37.60, 50.40], [38.00, 49.90], [39.00, 49.85], [40.10, 49.60], [39.60, 48.60],
    [39.80, 47.85], [38.20, 47.10], [37.40, 46.90], [36.60, 46.70], [35.40, 46.40], [34.90, 46.10],
    [36.50, 45.40], [35.40, 45.00], [34.40, 44.50], [33.60, 44.40], [32.70, 45.00], [32.50, 45.40],
    [33.60, 46.10], [32.90, 46.10], [32.00, 46.50], [31.50, 46.55], [30.70, 46.40], [29.70, 45.30],
    [28.30, 45.50], [28.40, 46.40], [29.60, 46.40], [30.00, 47.00], [29.50, 47.50], [28.40, 48.15],
    [27.00, 48.35], [26.00, 48.20], [24.90, 47.75], [24.00, 47.90], [22.90, 47.95]
];
function mapXY(lon, lat) { return [(lon - MAP.lonMin) * MAP.scale * MAP.kx, (MAP.latMax - lat) * MAP.scale]; }
function mapLonLat(x, y) { return [x / (MAP.scale * MAP.kx) + MAP.lonMin, MAP.latMax - y / MAP.scale]; }

// opts: points [{lon, lat, color, r, label, caption, title}], center {lat, lon}, radius_km, onPick(lat, lon)
function renderMap(el, opts) {
    opts = opts || {};
    const outline = UA_OUTLINE.map(([lon, lat]) => mapXY(lon, lat).map(v => v.toFixed(1)).join(',')).join(' ');
    let s = `<svg viewBox="0 0 ${MAP.W} ${MAP.H}" class="map-svg">` +
            `<polygon points="${outline}" fill="#e8f1f8" stroke="#94a3b8" stroke-width="1.5" stroke-linejoin="round"/>`;
    if (opts.center) {
        const [cx, cy] = mapXY(opts.center.lon, opts.center.lat);
        if (opts.radius_km) {
            s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(opts.radius_km / 111 * MAP.scale).toFixed(1)}" ` +
                 `fill="rgba(14,165,233,.12)" stroke="#0ea5e9" stroke-width="1.5" stroke-dasharray="6 4"/>`;
        }
        s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="#ef4444" stroke="#fff" stroke-width="2">` +
             `<title>Центр пошуку</title></circle>`;
    }
    (opts.points || []).forEach(p => {
        const [x, y] = mapXY(p.lon, p.lat), r = p.r || 5;
        s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${p.color || '#0ea5e9'}" stroke="#fff" stroke-width="1.5">` +
             `<title>${esc(p.title || '')}</title></circle>`;
        if (p.label) s += `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${esc(p.label)}</text>`;
        if (p.caption) s += `<text x="${x.toFixed(1)}" y="${(y + r + 13).toFixed(1)}" text-anchor="middle" font-size="11" fill="#334155">${esc(p.caption)}</text>`;
    });
    s += `<text x="8" y="502" font-size="11" fill="#94a3b8">Схематичний контур країни, проєкція наближена</text></svg>`;
    el.innerHTML = s;
    if (opts.onPick) {                                   // клік по мапі повертає координати точки
        const svg = el.querySelector('svg');
        svg.style.cursor = 'crosshair';
        svg.onclick = (e) => {
            const pt = svg.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const p = pt.matrixTransform(svg.getScreenCTM().inverse());
            const [lon, lat] = mapLonLat(p.x, p.y);
            opts.onPick(lat, lon);
        };
    }
}