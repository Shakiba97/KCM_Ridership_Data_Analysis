const GEO_URL   = 'data/zones.geojson';
const FLOWS_URL = 'data/flows.json';
const ATTRS_URL = 'data/zone_attributes.json';

const leafletMap = L.map('map', { zoomControl: true })
  .setView([47.5, -122.2], 15);

L.tileLayer(
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  {
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' +
      ' contributors',
    maxZoom: 19,
  }
).addTo(leafletMap);
const mapContainer = leafletMap.getContainer();
const svg = d3.select(mapContainer)
  .append('svg')
  .style('position', 'absolute')
  .style('top', '0').style('left', '0')
  .style('width', '100%').style('height', '100%')
  .style('z-index', 400)
  .style('pointer-events', 'none');   
const zonesLayer = svg.append('g')
  .style('pointer-events', 'all');    
const arcsLayer = svg.append('g')
  .style('pointer-events', 'all');    

svg.append('defs')
  .append('marker')
    .attr('id',          'circle')
    .attr('viewBox',     '0 0 10 10')
    .attr('refX',        5).attr('refY', 5)
    .attr('markerUnits', 'userSpaceOnUse')
    .attr('markerWidth',  8).attr('markerHeight', 8)
  .append('circle')
    .attr('cx', 5).attr('cy', 5).attr('r', 4)
    .attr('fill', '#fd6c04');

const pathGen = d3.geoPath().projection(
  d3.geoTransform({
    point: function (lon, lat) {
      const { x, y } = leafletMap.latLngToContainerPoint(L.latLng(lat, lon));
      this.stream.point(x, y);
    },
  })
);

const geoCentroids = {};
function screenPos(name) {
  const c = geoCentroids[name];
  if (!c) return null;
  const { x, y } = leafletMap.latLngToContainerPoint(L.latLng(c[1], c[0]));
  return [x, y];
}

const tooltip = d3.select('#tooltip');
function showTooltip(event, html) {
  tooltip.style('opacity', 1).html(html);
  positionTooltip(event);
}
function hideTooltip() { tooltip.style('opacity', 0); }
function positionTooltip(event) {
  tooltip
    .style('left', (event.pageX + 14) + 'px')
    .style('top',  (event.pageY - 10) + 'px');
}

let selectedZone = null;
let topPercent   = 20;
let _flows, _geojson, _attrs;

document.getElementById('percent-slider').addEventListener('input', function () {
  topPercent = +this.value;
  document.getElementById('percent-value').textContent = topPercent;
  if (selectedZone !== null) drawFlows(selectedZone, false);
});

Promise.all([
  d3.json(GEO_URL),
  d3.json(FLOWS_URL),
  d3.json(ATTRS_URL).catch(() => ({})),
]).then(([geojson, flows, attrs]) => {
  document.getElementById('loading-msg').style.display = 'none';
  _flows   = flows;
  _geojson = geojson;
  _attrs   = attrs || {};

  geojson.features.forEach(f => {
    geoCentroids[f.properties.NAME] = d3.geoCentroid(f);
  });

  const [[w, s], [e, n]] = d3.geoBounds(geojson);
  leafletMap.fitBounds([[s, w], [n, e]]);
  leafletMap.setZoom(10);
  if (window.innerWidth <= 800) leafletMap.setView([47.56, -122.27], 10);

  zonesLayer.selectAll('.zone-path')
    .data(geojson.features)
    .join('path')
      .attr('class', d =>
        'zone-path ' + (d.properties.TYPE === 'neighborhood' ? 'zone-hood' : 'zone-city'))
      .style('pointer-events', 'all')
      .on('mousemove', (event, d) => {
        const type = d.properties.TYPE === 'neighborhood' ? 'Seattle neighbourhood' : 'KC city';
        showTooltip(event, `<strong>${d.properties.NAME}</strong><br><span style="color:#64748b;font-size:11px">${type}</span>`);
      })
      .on('mouseleave', hideTooltip)
      .on('click', (event, d) => {
        L.DomEvent.stopPropagation(event);   // don't let click bubble to Leaflet map
        const name = d.properties.NAME;
        if (selectedZone === name) { clearFlows(); return; }
        selectedZone = name;
        drawFlows(name, true);
      });

  redraw();

  leafletMap.on('viewreset moveend zoom move', redraw);

}).catch(err => {
  document.getElementById('loading-msg').textContent =
    'The map data could not be loaded. Please refresh the page.';
  console.error(err);
});

function redraw() {
  zonesLayer.selectAll('.zone-path').attr('d', pathGen);
  if (selectedZone !== null) drawFlows(selectedZone, false);
}

/*  flow arcs  */
function drawFlows(zoneName, animate) {
  zonesLayer.selectAll('.zone-path')
    .classed('selected', d => d.properties.NAME === zoneName);

  const src = screenPos(zoneName);
  if (!src) return;

  const allFlows = (_flows[zoneName] || [])
    .filter(([dest]) => dest !== zoneName && geoCentroids[dest]);

  const topN = Math.max(1, Math.ceil(allFlows.length * topPercent / 100));
  const rows  = allFlows.slice(0, topN);

  arcsLayer.selectAll('*').remove();

  if (!rows.length) { updateSidebar(zoneName, [], 0, null); return; }

  const maxCount   = rows[0][1];
  const colorScale = d3.scaleSequential(d3.interpolateYlOrRd).domain([0, maxCount]);

  rows.forEach(([dest, count], i) => {
    const dst = screenPos(dest);
    if (!dst) return;

    const [x1, y1] = src;
    const [x2, y2] = dst;
    const cx = (x1 + x2) / 2 - (y2 - y1) * 0.3;
    const cy = (y1 + y2) / 2 + (x2 - x1) * 0.3;

    const arc = arcsLayer.append('path')
      .attr('class',          'flow-arc')
      .attr('d',              `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`)
      .attr('stroke',         colorScale(count))
      .attr('stroke-width',   3)
      .attr('stroke-opacity', 0.75)
      .attr('marker-end',     'url(#circle)');

    if (animate) {
      const len = arc.node().getTotalLength();
      arc
        .attr('stroke-dasharray',  `${len} ${len}`)
        .attr('stroke-dashoffset', len)
        .transition()
          .delay(i * 25).duration(350).ease(d3.easeLinear)
          .attr('stroke-dashoffset', 0);
    }
  });

  updateSidebar(zoneName, rows, maxCount, colorScale);
  updateRightPanel(zoneName, rows);
}

function clearFlows() {
  selectedZone = null;
  arcsLayer.selectAll('*').remove();
  zonesLayer.selectAll('.zone-path').classed('selected', false);
  document.getElementById('zone-results').innerHTML =
    `<p class="hint">Click any city or Seattle neighbourhood to explore its outgoing transit flows.</p>`;
  document.getElementById('right-panel').innerHTML =
    `<h2 style="margin-bottom:12px">Zone Profile</h2>
     <p class="hint">Select a zone to see demographics and destination land use.</p>`;
}

function fmtPct(v)  { return v != null ? (v * 100).toFixed(1) + '%' : '—'; }
function fmtNum(v)  { return v != null ? Math.round(v).toLocaleString() : '—'; }
function fmtDollar(v) { return v != null ? '$' + Math.round(v).toLocaleString() : '—'; }

function demographicsPanel(zoneName) {
  const a = (_attrs || {})[zoneName];
  if (!a) return '';
  return `
    <div class="env-section">
      <div class="env-title">Population &amp; Demographics</div>
      <div class="env-grid">
        <span class="env-label">Population</span>
        <span class="env-value">${fmtNum(a.population)}</span>
        <span class="env-label">Households</span>
        <span class="env-value">${fmtNum(a.households)}</span>
        <span class="env-label">Median income</span>
        <span class="env-value">${fmtDollar(a.med_income)}</span>
        <span class="env-label">Median age</span>
        <span class="env-value">${a.med_age != null ? a.med_age : '—'}</span>
        <span class="env-label">Transit commute</span>
        <span class="env-value">${fmtPct(a.transit_share)}</span>
        <span class="env-label">Non-white</span>
        <span class="env-value">${fmtPct(a.pct_nonwhite)}</span>
      </div>
    </div>`;
}

const SECTORS = [
  { key: 'retail_jobs',       label: 'Retail',       color: '#f59e0b' },
  { key: 'fires_jobs',        label: 'Office/FIRES',  color: '#3b82f6' },
  { key: 'gov_jobs',          label: 'Government',   color: '#8b5cf6' },
  { key: 'edu_jobs',          label: 'Education',    color: '#10b981' },
  { key: 'manuf_jobs',        label: 'Industrial',   color: '#ef4444' },
];

function destinationLandUsePanel(rows) {
  const zonesWithData = rows.filter(([d]) => (_attrs || {})[d]).length;
  if (zonesWithData === 0) return '';
  return `
    <div class="env-section" id="dest-lu-section">
      <div class="env-title">Land Use of Shown Destinations</div>
      <div class="dest-lu-sub" id="dest-lu-sub"></div>
      <svg id="dest-lu-chart"></svg>
    </div>`;
}

function drawDestLUChart(rows) {
  const svg = d3.select('#dest-lu-chart');
  if (svg.empty()) return;

  const data = SECTORS.map(s => {
    let val = 0;
    rows.forEach(([dest]) => {
      const a = (_attrs || {})[dest];
      if (a) val += a[s.key] || 0;
    });
    return { label: s.label, color: s.color, value: val };
  });

  const grandTotal = data.reduce((s, d) => s + d.value, 0);
  if (grandTotal === 0) return;

  const zonesWithData = rows.filter(([d]) => (_attrs || {})[d]).length;
  document.getElementById('dest-lu-sub').textContent =
    `${zonesWithData} zones — ${grandTotal.toLocaleString()} jobs`;

  const W = 248, margin = { top: 6, right: 46, bottom: 6, left: 90 };
  const innerW = W - margin.left - margin.right;
  const rowH = 28, innerH = data.length * rowH;
  const H = innerH + margin.top + margin.bottom;

  svg.attr('width', W).attr('height', H);
  svg.selectAll('*').remove();

  const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

  const x = d3.scaleLinear().domain([0, grandTotal]).range([0, innerW]);

  data.forEach((d, i) => {
    const y = i * rowH + rowH / 2;

    g.append('text')
      .attr('x', -8).attr('y', y).attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .attr('font-size', '12px').attr('fill', '#475569')
      .text(d.label);
    g.append('rect')
      .attr('x', 0).attr('y', y - 8)
      .attr('width', innerW).attr('height', 16)
      .attr('fill', '#f1f5f9').attr('rx', 3);
    const bw = x(d.value);
    g.append('rect')
      .attr('x', 0).attr('y', y - 8)
      .attr('width', bw).attr('height', 16)
      .attr('fill', d.color).attr('rx', 3);
    const pct = ((d.value / grandTotal) * 100).toFixed(1) + '%';
    g.append('text')
      .attr('x', bw + 6).attr('y', y).attr('dy', '0.35em')
      .attr('font-size', '12px').attr('font-weight', '600')
      .attr('fill', '#1e293b')
      .text(pct);
  });
}

function updateSidebar(zoneName, rows, maxCount, colorScale) {
  const total = rows.reduce((s, [, c]) => s + c, 0);

  const items = rows.map(([dest, count]) => {
    const barW = Math.round((count / maxCount) * 74);
    return `
      <div class="flow-item">
        <span class="flow-dest" title="${dest}">${dest}</span>
        <div class="flow-bar" style="width:${barW}px;background:${colorScale(count)}"></div>
        <span class="flow-count">${count.toLocaleString()}</span>
      </div>`;
  }).join('');

  document.getElementById('zone-results').innerHTML = `
    <div class="zone-info">
      <div class="zone-label">Selected Zone</div>
      <div class="zone-id">${zoneName}</div>
      <div class="zone-total">
        ${total.toLocaleString()} trips &mdash; ${rows.length} destination${rows.length !== 1 ? 's' : ''}
      </div>
    </div>
    <div class="flow-list">
      <div class="flow-list-header">Top Destinations</div>
      ${items || '<p class="hint">No flows recorded for this zone.</p>'}
    </div>
    <p class="hint" style="margin-top:12px">Click the zone again to deselect.</p>
  `;
}

function updateRightPanel(zoneName, rows) {
  document.getElementById('right-panel').innerHTML =
    `<h2 style="margin-bottom:12px">Zone Profile</h2>` +
    demographicsPanel(zoneName) +
    destinationLandUsePanel(rows);
  drawDestLUChart(rows);
}