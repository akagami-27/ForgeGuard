const NAV_ITEMS = [
  ["/overview", "Overview", "◈"],
  ["/machines", "Machine monitoring", "⚙"],
  ["/telemetry", "Live telemetry", "⌁"],
  ["/security", "Security events", "⬡"],
  ["/analytics", "Analytics & reports", "▥"],
  ["/grafana", "Grafana monitoring", "◉"],
  ["/settings", "System settings", "⚙"],
];

const RANGE_HOURS = { "24h": 24, "7d": 168, "30d": 720 };
const pageContent = document.getElementById("page-content");
let snapshot = null;
let currentPath = "/overview";
let selectedDevice = "machine-a";
let selectedRange = "24h";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function isMock() {
  return Boolean(snapshot && ["mock", "synthetic"].includes(snapshot.source) && snapshot.is_mock === true);
}

function deviceState(device) {
  if (isMock()) return "SYNTHETIC";
  if (!device) return "UNAVAILABLE";
  const age = Date.now() - new Date(device.last_seen).getTime();
  if (!Number.isFinite(age)) return "UNKNOWN";
  return age <= 15000 ? "LIVE" : "STALE";
}

function sourceWord(mockText, liveText) {
  return isMock() ? mockText : liveText;
}

function deviceSourceLabel(device) {
  if (snapshot?.source === "synthetic") return "SYNTHETIC TEST SOURCE";
  if (isMock()) return "SYNTHETIC FALLBACK";
  return device?.device_type === "physical" ? "PHYSICAL DEVICE" : "UNKNOWN DEVICE SOURCE";
}

function updateSourcePresentation(data) {
  const mock = data.is_mock === true;
  const syntheticPipeline = data.source === "synthetic";
  const latestDevice = data.devices?.[0];
  const lastSeenAge = latestDevice ? Date.now() - new Date(latestDevice.last_seen).getTime() : Infinity;
  const deviceFresh = Number.isFinite(lastSeenAge) && lastSeenAge >= -5000 && lastSeenAge <= 15000;
  const sidebarDot = document.getElementById("sidebar-status-dot");
  const sidebarTitle = document.getElementById("sidebar-status-title");
  const sidebarDetail = document.getElementById("sidebar-status-detail");
  if (mock || syntheticPipeline) {
    sidebarTitle.textContent = syntheticPipeline ? "TEST ENVIRONMENT" : "DEMO ENVIRONMENT";
    sidebarDetail.textContent = syntheticPipeline ? "Synthetic pipeline data" : "Synthetic preview data";
    sidebarDot.className = "status-dot amber";
  } else {
    sidebarTitle.textContent = "LIVE ENVIRONMENT";
    sidebarDetail.textContent = deviceFresh ? "Physical telemetry receiving" : "Waiting for fresh telemetry";
    sidebarDot.className = `status-dot ${deviceFresh ? "green" : "amber"}`;
  }
  const modePill = document.getElementById("mode-pill");
  const banner = document.querySelector(".demo-banner");
  modePill.classList.toggle("live-mode", !mock);
  modePill.innerHTML = `<span class="status-dot ${mock ? "amber" : "green"}"></span><span id="mode-label">${syntheticPipeline ? "SYNTHETIC TEST PIPELINE" : mock ? "MOCK DATA" : "VERIFIED LIVE API"}</span>`;
  banner.classList.toggle("live-banner", !mock);
  document.getElementById("banner-icon").textContent = mock ? "!" : "✓";
  document.getElementById("banner-title").textContent = syntheticPipeline ? "Synthetic pipeline test data" : mock ? "Synthetic fallback data" : (data.devices?.length ? "Verified bridge telemetry" : "Telemetry unavailable");
  document.getElementById("banner-description").textContent = mock
    ? syntheticPipeline ? "Bridge-validated and Mobius-stored test readings; these are not physical sensor measurements." : "Synthetic readings and security scenarios below are not live telemetry or real incidents."
    : "Data is provided by the verified bridge snapshot; freshness is shown per device.";
  document.getElementById("banner-source").textContent = syntheticPipeline ? "SOURCE · VERIFIED SYNTHETIC TEST" : mock ? "SOURCE · SYNTHETIC FALLBACK" : "SOURCE · VERIFIED SNAPSHOT API";
  document.getElementById("footer-source").textContent = `Data source: ${syntheticPipeline ? "synthetic pipeline test" : mock ? "synthetic fallback" : "verified snapshot API"}`;
}

function navMarkup() {
  const group = (items) => items.map(([path, label, icon]) => `
    <a class="nav-link" href="${path}" data-route="${path}" ${currentPath === path ? 'aria-current="page"' : ""}>
      <span class="nav-icon" aria-hidden="true">${icon}</span><span>${label}</span>
    </a>`).join("");
  return `<div class="nav-group-label">OPERATIONS</div>${group(NAV_ITEMS.slice(0, 3))}
    <div class="nav-group-label">SECURITY</div>${group(NAV_ITEMS.slice(3, 4))}
    <div class="nav-group-label">INSIGHTS & SYSTEM</div>${group(NAV_ITEMS.slice(4))}`;
}

function routeTitle() {
  return (NAV_ITEMS.find(([path]) => path === currentPath) || NAV_ITEMS[0])[1];
}

function goTo(path, replace = false) {
  const legacySecurityRoute = ["/attacks", "/audit"].includes(path);
  currentPath = legacySecurityRoute ? "/security" : NAV_ITEMS.some(([candidate]) => candidate === path) ? path : "/overview";
  if (replace) history.replaceState({}, "", currentPath);
  else history.pushState({}, "", currentPath);
  document.getElementById("navigation").innerHTML = navMarkup();
  document.getElementById("current-section").textContent = routeTitle();
  closeMobileNav();
  renderPage();
}

async function fetchSnapshot() {
  setBusy(true);
  try {
    const response = await fetch("/api/v1/snapshot", { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error(`Dashboard API returned ${response.status}`);
    const data = await response.json();
    const validMock = data.source === "mock" && data.is_mock === true;
    const validSynthetic = data.source === "synthetic" && data.is_mock === true && data.verified === true;
    const validLive = data.source === "live" && data.is_mock === false && data.verified === true;
    if (!validMock && !validSynthetic && !validLive) throw new Error("Unverified data source; refusing to label it as live.");
    snapshot = data;
    updateSourcePresentation(data);
    document.getElementById("last-updated").textContent = `Updated ${formatDate(data.generated_at)}`;
    renderPage();
  } catch (error) {
    pageContent.innerHTML = `<section class="error-state"><div class="error-symbol" aria-hidden="true">!</div><p class="eyebrow">DASHBOARD API</p><h1>Data could not be loaded</h1><p>${escapeHtml(error.message)} The dashboard will not silently substitute browser-side values.</p><button class="button button-primary" id="retry-load" type="button">Retry connection</button></section>`;
    const retry = document.getElementById("retry-load");
    if (retry) retry.addEventListener("click", fetchSnapshot);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  pageContent.setAttribute("aria-busy", busy ? "true" : "false");
}

function renderPage() {
  if (!snapshot) return;
  const pages = {
    "/overview": renderOverview,
    "/machines": renderMachines,
    "/telemetry": renderTelemetry,
    "/security": renderSecurity,
    "/analytics": renderAnalytics,
    "/grafana": renderGrafana,
    "/settings": renderSettings,
  };
  pageContent.innerHTML = pages[currentPath]();
  bindPageInteractions();
}

function pageHeading(title, subtitle, actions = "") {
  return `<div class="page-heading"><div><p class="eyebrow">FORGEGUARD / ${escapeHtml(routeTitle()).toUpperCase()}</p><h1>${escapeHtml(title)}</h1><p class="page-subtitle">${escapeHtml(subtitle)}</p></div><div class="heading-actions">${actions}<span class="demo-tag">${isMock() ? "MOCK" : "LIVE"}</span></div></div>`;
}

function statCard(label, value, detail, icon, tone = "cyan") {
  const symbols = { DV: "▣", TP: "⌁", SE: "⬡", SQ: "№", ON: "●", SH: "✣", "T°": "♨", VR: "〰", ID: "◎", RX: "⇣", TS: "◷", EV: "◈", RJ: "⊘", HI: "⚑", UP: "↗", SC: "▤" };
  return `<article class="stat-card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon ${tone}" aria-hidden="true">${symbols[icon] || "✧"}</span></div><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></article>`;
}

function panel(title, subtitle, content, extraClass = "") {
  return `<section class="panel ${extraClass}"><div class="panel-heading"><div><h2>${escapeHtml(title)}</h2>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}</div></div>${content}</section>`;
}

function getDevice(deviceId) {
  return snapshot.devices.find((device) => device.device_id === deviceId) || snapshot.devices[0];
}

function formatDate(value, options = {}) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Timestamp unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", ...options }).format(date);
}

function formatRelative(value) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  const source = isMock() ? " · synthetic" : "";
  if (minutes < 1) return `just now${source}`;
  if (minutes < 60) return `${minutes} min ago${source}`;
  return `${Math.floor(minutes / 60)} hr ago${source}`;
}

function formatMetric(value, places, suffix = "") {
  return value === null || value === undefined || !Number.isFinite(Number(value))
    ? "—"
    : `${Number(value).toFixed(places)}${suffix}`;
}

function rangeData(device, metric, range = selectedRange) {
  const hours = RANGE_HOURS[range] || 24;
  const cutoff = Date.now() - hours * 3600000;
  const filtered = device.history.filter((item) => new Date(item.timestamp).getTime() >= cutoff);
  const points = filtered;
  const step = Math.max(1, Math.ceil(points.length / 72));
  const sampled = points.filter((_, index) => index % step === 0 || index === points.length - 1);
  return sampled.map((item) => ({ time: new Date(item.timestamp), value: item[metric] == null ? NaN : Number(item[metric]) })).filter((item) => Number.isFinite(item.value));
}

function chartSvg(device, metric, color, label, unit, range = selectedRange) {
  const values = rangeData(device, metric, range);
  if (!values.length) {
    return `<div class="empty-state compact"><strong>No telemetry in this range</strong><span>${escapeHtml(device.name)} has no readings in the selected period.</span></div>`;
  }
  const width = 720;
  const height = 220;
  const pad = { left: 44, right: 14, top: 12, bottom: 30 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const min = Math.min(...values.map((point) => point.value));
  const max = Math.max(...values.map((point) => point.value));
  const spread = Math.max(max - min, Math.abs(max) * 0.06, 0.1);
  const low = min - spread * 0.15;
  const high = max + spread * 0.15;
  const coordinates = values.map((point, index) => ({
    x: pad.left + (values.length <= 1 ? 0 : (index / (values.length - 1)) * plotW),
    y: pad.top + ((high - point.value) / (high - low)) * plotH,
    point,
  }));
  const path = coordinates.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const grid = [0, 1, 2, 3].map((index) => {
    const y = pad.top + (index / 3) * plotH;
    const value = high - (index / 3) * (high - low);
    return `<line class="chart-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y}" y2="${y}"/><text class="chart-axis" x="${pad.left - 8}" y="${y + 4}" text-anchor="end">${value.toFixed(metric === "temperature_c" ? 1 : 2)}</text>`;
  }).join("");
  const firstTime = values[0]?.time;
  const lastTime = values[values.length - 1]?.time;
  const seriesName = metric === "temperature_c" ? "temperature-series" : "vibration-series";
  return `<div class="chart-legend"><span class="legend-dot ${seriesName}"></span><span>${escapeHtml(label)}</span><span class="chart-unit">${escapeHtml(unit)}</span></div>
    <div class="chart-wrap"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)} trend chart in ${escapeHtml(unit)}">
      ${grid}<path class="chart-area" d="${path} L${coordinates.at(-1)?.x || pad.left},${height - pad.bottom} L${coordinates[0]?.x || pad.left},${height - pad.bottom} Z" fill="${color}" opacity="0.08"/>
      <path class="chart-line" d="${path}" stroke="${color}"/>
      ${coordinates.filter((_, index) => index === coordinates.length - 1).map((point) => `<circle class="chart-point" cx="${point.x}" cy="${point.y}" r="4" fill="${color}"><title>${point.point.value} ${escapeHtml(unit)}</title></circle>`).join("")}
      <text class="chart-axis" x="${pad.left}" y="${height - 6}">${firstTime ? escapeHtml(firstTime.toLocaleDateString(undefined, { month: "short", day: "numeric" })) : "—"}</text>
      <text class="chart-axis" x="${width - pad.right}" y="${height - 6}" text-anchor="end">${lastTime ? escapeHtml(lastTime.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })) : "—"}</text>
    </svg></div>`;
}

function chartPanel(title, device, metric, color, unit, range = selectedRange) {
  const hardwareName = metric === "temperature_c" ? "DS18B20 temperature sensor" : "MPU6050 accelerometer";
  return panel(title, `${hardwareName} · ${range} · ${sourceWord("synthetic history", "verified history")}`, chartSvg(device, metric, color, title, unit, range), "chart-panel");
}

function deviceCard(device) {
  return `<article class="device-card">
    <div class="device-card-head"><div class="device-avatar">A</div><div><h3>${escapeHtml(device.name)}</h3><span class="device-kind">${deviceSourceLabel(device)}</span><span class="muted mono">${escapeHtml(device.device_id)}</span></div><span class="mock-status">${escapeHtml(device.connectivity)}</span></div>
    <div class="device-status-row"><span>Sensor status</span><strong>${escapeHtml(device.sensor_status)}</strong></div>
    <div class="reading-grid">
      <div class="reading"><span>Temperature</span><strong>${formatMetric(device.latest.temperature_c, 2)}<small> °C</small></strong></div>
      <div class="reading"><span>Vibration RMS</span><strong>${formatMetric(device.latest.vibration_rms_m_s2, 3)}<small> m/s2</small></strong></div>
    </div>
    <div class="device-card-foot"><span>Seq ${escapeHtml(device.latest.sequence)}</span><span>${escapeHtml(formatRelative(device.last_seen))}</span></div>
  </article>`;
}

function emptyTableRow(colspan, message) {
  return `<tr class="empty-table-row"><td colspan="${colspan}"><span class="empty-inline">${escapeHtml(message)}</span></td></tr>`;
}

function compactTelemetryTable(devices) {
  const rows = devices.map((device) => `<tr>
    <td><span class="table-device"><span class="device-mini">A</span><span><strong>${escapeHtml(device.name)}</strong><small>${deviceSourceLabel(device)} · ${escapeHtml(device.firmware || device.device_id)}</small></span></span></td>
    <td>${formatMetric(device.latest.temperature_c, 2)} °C</td><td>${formatMetric(device.latest.vibration_rms_m_s2, 3)} m/s²</td>
    <td class="mono">${escapeHtml(device.latest.sequence)}</td><td>${escapeHtml(formatDate(device.latest.timestamp))}</td><td><span class="${isMock() ? "mock-status" : "severity low"}">${isMock() ? "SYNTHETIC" : `${escapeHtml(device.connectivity)} · ${escapeHtml(device.latest.machine_status)}`}</span></td>
  </tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Device / firmware</th><th>Temperature</th><th>Vibration RMS</th><th>Sequence</th><th>Last received</th><th>Connection / sensor</th></tr></thead><tbody>${rows || emptyTableRow(6, "No device telemetry is available.")}</tbody></table></div>`;
}

function overviewTelemetryInsights() {
  const devices = snapshot.devices || [];
  const samples = devices.flatMap((device) => historyInRange(device, "24h"));
  const temperatures = samples.map((item) => Number(item.temperature_c)).filter(Number.isFinite);
  const vibrations = samples.map((item) => Number(item.vibration_rms_m_s2)).filter(Number.isFinite);
  const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const min = (values) => values.length ? Math.min(...values) : null;
  const max = (values) => values.length ? Math.max(...values) : null;
  const latestStatus = devices.length ? devices.map((device) => `${device.name}: ${device.sensor_status}`).join(" · ") : "No device status available";
  const metric = (label, value, detail, tone = "cyan") => `<div class="insight-metric"><span>${escapeHtml(label)}</span><strong class="${tone}">${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></div>`;
  const tempRange = temperatures.length ? `${formatMetric(min(temperatures), 1)}–${formatMetric(max(temperatures), 1)} °C` : "—";
  const vibrationPeak = vibrations.length ? `${formatMetric(max(vibrations), 3)} m/s²` : "—";
  return panel("24-hour telemetry insights", sourceWord("Synthetic history · descriptive statistics only", "Bridge-accepted physical readings · descriptive statistics only"), `<div class="insight-grid">${metric("ACCEPTED SAMPLES", String(samples.length), "Retained in the 24h history")}${metric("TEMPERATURE RANGE", tempRange, `Average ${formatMetric(average(temperatures), 2)} °C`)}${metric("VIBRATION PEAK", vibrationPeak, `Average ${formatMetric(average(vibrations), 3)} m/s²`, "violet")}${metric("SENSOR REPORT", devices.length ? devices.map((device) => device.sensor_status).join(" / ") : "—", latestStatus, devices.every((device) => String(device.sensor_status).toUpperCase() === "OK") ? "green" : "amber")}</div><p class="insight-footnote">Statistics summarize retained samples, not machine safety limits. No alarm threshold or fault diagnosis is inferred by these values.</p>`, "overview-insights");
}

function hardwareInventoryPanel() {
  const items = [
    ["ESP32 development board", "Main edge controller · Wi-Fi connectivity · secure MQTT client", "Controller", "🧠"],
    ["MPU6050 motion sensor", "Accelerometer data sampled over I²C · SDA GPIO 21 · SCL GPIO 22 · address 0x68", "Vibration", "〰️"],
    ["DS18B20 temperature sensor", "Digital temperature measurement · data line GPIO 4", "Temperature", "🌡️"],
    ["Breadboard and jumper wires", "Prototype wiring and common ground between the ESP32 and sensor modules", "Assembly", "🔌"],
  ];
  return panel("Hardware inventory", "Physical components and their monitoring roles", `<div class="hardware-grid">${items.map(([name, detail, role, emoji], index) => `<article class="hardware-item"><span class="hardware-index" aria-hidden="true">${emoji}</span><div><span class="hardware-role">${escapeHtml(role)}</span><h3>${escapeHtml(name)}</h3><p>${escapeHtml(detail)}</p></div></article>`).join("")}</div><div class="hardware-note"><strong>Board identification:</strong> The firmware targets the ESP32 Arduino platform. The exact ESP32 board/module model has not yet been confirmed, so the dashboard does not assume a specific DevKit or WROOM variant.</div>`, "hardware-panel");
}

function acceptanceSummaryPanel() {
  const devices = snapshot.devices || [];
  const accepted = devices.reduce((total, device) => total + historyInRange(device, "24h").length, 0);
  const events = snapshot.security_events || [];
  const rejected = events.filter((event) => String(event.status).toUpperCase() === "REJECTED").length;
  const acceptedLabel = isMock() ? "TEST SAMPLES" : "ACCEPTED SAMPLES";
  const rejectedLabel = isMock() ? "TEST REJECTIONS" : "REJECTED EVENTS";
  return panel("Telemetry validation · last 24 hours", "Message counts from the dashboard snapshot; test data is never presented as physical measurements", `<div class="acceptance-grid"><article class="acceptance-metric accepted"><span>${acceptedLabel}</span><strong>${accepted}</strong><small>${isMock() ? "Synthetic preview / integration-test history" : "Records retained after bridge validation"}</small></article><article class="acceptance-metric rejected"><span>${rejectedLabel}</span><strong>${isMock() && snapshot.source === "mock" ? "—" : rejected}</strong><small>${isMock() ? "Synthetic events only; not production rejection totals" : "Security events rejected by validation controls"}</small></article><article class="acceptance-metric"><span>DEVICE IDENTIFIED</span><strong>Machine A</strong><small>Registered device ID: machine-a</small></article><article class="acceptance-metric"><span>VALIDATION RESULT</span><strong>${isMock() ? "TEST MODE" : rejected ? "REVIEW" : "ACCEPTED"}</strong><small>${isMock() ? "Not evidence of live hardware operation" : "Based on the current bridge event snapshot"}</small></article></div>`, "acceptance-panel");
}

function renderOverview() {
  const connected = snapshot.devices.filter((device) => deviceState(device) === "LIVE").length;
  const events = snapshot.security_events || [];
  const rejected = events.filter((event) => String(event.status).toUpperCase() === "REJECTED").length;
  const highSeverity = events.filter((event) => ["high", "critical"].includes(String(event.severity).toLowerCase())).length;
  const latestSequence = snapshot.devices.reduce((max, device) => Math.max(max, Number(device.latest.sequence) || 0), 0);
  const primaryCharts = snapshot.devices.length
    ? `<div class="chart-grid-two overview-charts">${chartPanel("Temperature trend", getDevice("machine-a"), "temperature_c", "#49d6c4", "°C")}${chartPanel("Vibration RMS trend", getDevice("machine-a"), "vibration_rms_m_s2", "#a78bfa", "m/s²")}</div>`
    : `<div class="empty-state"><strong>No device data available</strong><span>Connect a verified telemetry provider to populate the overview.</span></div>`;
  const services = snapshot.system.services.map((service) => {
    const state = String(service.state).toLowerCase();
    const healthy = /receiving|available|snapshot api available|healthy|online/.test(state);
    const tone = healthy ? "green" : /unavailable|offline|error|failed/.test(state) ? "rose" : "amber";
    return `<div class="overview-service"><span class="service-dot ${tone}"></span><div><strong>${escapeHtml(service.name)}</strong><small>${escapeHtml(service.state)}</small></div></div>`;
  }).join("");
  const securitySummary = `<div class="overview-security-stats"><div><strong>${events.length}</strong><span>Unique events</span></div><div><strong>${rejected}</strong><span>Rejected</span></div><div><strong>${highSeverity}</strong><span>High / critical</span></div></div><div class="overview-event-list">${securityEventRows(events.slice(0, 4))}</div><a class="panel-link" href="/security" data-route="/security">View all security events →</a>`;
  return `${pageHeading("Machine condition & security overview", "Monitor Machine A, review sensor readings and understand telemetry validation results.")}
    <div class="kpi-grid overview-kpis">
       ${statCard(isMock() ? "SYNTHETIC DEVICE" : "MACHINE CONNECTIVITY", `${connected} / ${snapshot.devices.length}`, sourceWord("Preview only · physical connection not verified", "Fresh physical telemetry · 15-second freshness window"), "DV", "cyan")}
       ${statCard("TELEMETRY PIPELINE", snapshot.system.pipeline === "connected" ? "CONNECTED" : "NOT CONNECTED", snapshot.system.mqtt_status || snapshot.system.pipeline_label, "TP", snapshot.system.pipeline === "connected" ? "green" : "amber")}
       ${statCard(isMock() ? "DEMO SECURITY EVENTS" : "SECURITY EVENTS", String(events.length), sourceWord("Illustrative examples · not real incidents", `${rejected} rejected · ${highSeverity} high / critical`), "SE", "violet")}
       ${statCard("LATEST SAMPLE SEQUENCE", latestSequence ? String(latestSequence) : "—", snapshot.devices[0] ? `Received ${formatRelative(snapshot.devices[0].last_seen)}` : "No device readings", "SQ", "green")}
    </div>
    <div class="overview-layout">
      <div class="stack overview-primary">
         ${panel("Detected machine · Machine A", `${sourceWord("Synthetic preview readings", "Physical device telemetry")} · latest available sample`, compactTelemetryTable(snapshot.devices), "table-panel")}
      </div>
      <div class="stack overview-secondary">
        ${panel("Pipeline health", "Current service state", `<div class="overview-services">${services}</div>`, "overview-compact-panel")}
      </div>
    </div>
    ${primaryCharts}
     ${acceptanceSummaryPanel()}
     ${hardwareInventoryPanel()}
     ${overviewTelemetryInsights()}`;
}

function renderMachines() {
  if (!snapshot.devices.length) {
    return `${pageHeading("Machine monitoring", "Machine health, operating condition and historical trends.")}<div class="empty-state"><strong>No device records available</strong><span>The verified dashboard API returned no devices.</span></div>`;
  }
  const connected = snapshot.devices.filter((device) => deviceState(device) === "LIVE").length;
  const healthy = snapshot.devices.filter((device) => String(device.sensor_status).toUpperCase() === "OK" && deviceState(device) === "LIVE").length;
  const latest = snapshot.devices[0].latest;
  return `${pageHeading("Machine A · condition monitoring", "Detected machine identity, hardware inventory, sensor health and operating measurements.")}
    <div class="inline-notice"><span class="status-dot ${isMock() ? "amber" : "green"}"></span> ${sourceWord("Synthetic fallback readings; physical sensor connectivity is unavailable.", "Read-only health view based on bridge-accepted physical telemetry.")}</div>
    <div class="kpi-grid machine-kpi-grid">
      ${statCard("MACHINES ONLINE", `${connected} / ${snapshot.devices.length}`, "Fresh telemetry within 15 seconds", "ON", "cyan")}
      ${statCard("SENSOR HEALTH", `${healthy} / ${snapshot.devices.length} OK`, "Latest reported sensor status", "SH", healthy ? "green" : "amber")}
      ${statCard("TEMPERATURE", `${formatMetric(latest.temperature_c, 2)} °C`, "Latest machine reading", "T°", "cyan")}
      ${statCard("VIBRATION RMS", `${formatMetric(latest.vibration_rms_m_s2, 3)} m/s²`, "Latest machine reading", "VR", "violet")}
    </div>
    <div class="chart-grid-two machine-trend-grid">${snapshot.devices.map((device) => `${chartPanel(`${device.name} · temperature trend`, device, "temperature_c", "#49d6c4", "°C")}${chartPanel(`${device.name} · vibration trend`, device, "vibration_rms_m_s2", "#a78bfa", "m/s²")}`).join("")}</div>
     <div class="machine-identity-strip"><div><span class="identity-label">DETECTED MACHINE</span><strong>Machine A</strong><small>Registered identity · machine-a</small></div><div><span class="identity-label">FIRMWARE</span><strong>ForgeGuard Machine A V4</strong><small>ESP32 Arduino firmware</small></div><div><span class="identity-label">SENSORS</span><strong>MPU6050 + DS18B20</strong><small>Vibration and temperature monitoring</small></div></div>
     <div class="device-grid">${snapshot.devices.map(deviceCard).join("")}</div>
     ${hardwareInventoryPanel()}
     <div class="callout machine-health-note"><strong>Machine health interpretation</strong><span>Connectivity is based on telemetry freshness. Sensor health reflects the latest firmware status. Review the trend charts for changes over time; this dashboard does not infer an alarm or fault without a defined threshold.</span></div>`;
}

function deviceOptions() {
  return snapshot.devices.map((device) => `<option value="${escapeHtml(device.device_id)}" ${selectedDevice === device.device_id ? "selected" : ""}>${escapeHtml(device.name)} · Physical Device</option>`).join("");
}

function rangeOptions() {
  return Object.keys(RANGE_HOURS).map((range) => `<option value="${range}" ${selectedRange === range ? "selected" : ""}>${range}</option>`).join("");
}

function chartControls() {
  return `<label class="control-label">Device<select id="device-select" class="select-control">${deviceOptions()}</select></label><label class="control-label">Range<select id="range-select" class="select-control">${rangeOptions()}</select></label>`;
}

function telemetryFeedTable(device, range) {
  const points = historyInRange(device, range).slice(-50).reverse();
  const rows = points.map((item) => `<tr>
    <td class="mono">${escapeHtml(item.sequence)}</td>
    <td>${formatMetric(item.temperature_c, 2)} °C</td>
    <td>${formatMetric(item.vibration_rms_m_s2, 3)} m/s²</td>
    <td><span class="${String(item.machine_status).toUpperCase() === "OK" ? "severity low" : "severity high"}">${escapeHtml(item.machine_status || "UNKNOWN")}</span></td>
    <td class="mono">${escapeHtml(new Date(item.timestamp).toISOString().replace("T", " ").replace("Z", " UTC"))}</td>
    <td><span class="${item.is_mock ? "mock-status" : "severity low"}">${item.is_mock ? "SYNTHETIC" : "PHYSICAL"}</span></td>
  </tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Sequence</th><th>Temperature</th><th>Vibration RMS</th><th>Sensor status</th><th>Timestamp (UTC)</th><th>Source</th></tr></thead><tbody>${rows || emptyTableRow(6, "No telemetry messages in the selected period.")}</tbody></table></div>`;
}

function renderTelemetry() {
  if (!snapshot.devices.length) {
    return `${pageHeading("Live telemetry", "Incoming device messages and transport-level telemetry records.")}<div class="empty-state"><strong>No devices available</strong><span>The verified dashboard API returned no device telemetry.</span></div>`;
  }
  const device = getDevice(selectedDevice);
  const freshness = deviceState(device);
  const actions = `<div class="select-actions">${chartControls()}</div>`;
  const history = historyInRange(device, selectedRange);
  return `${pageHeading("Live telemetry", sourceWord("Synthetic message feed; live transport is unavailable.", "Incoming bridge-accepted messages, sequence numbers and UTC timestamps."), actions)}
    <div class="telemetry-state"><div class="telemetry-pulse"></div><div><strong>${escapeHtml(freshness)} · ${sourceWord("SYNTHETIC MESSAGE FEED", "VERIFIED TELEMETRY STREAM")}</strong><span>${sourceWord("Synthetic records are clearly marked and are not physical sensor measurements.", "This read-only feed refreshes automatically as new physical messages are accepted.")}</span></div><span class="${isMock() ? "mock-status" : "severity low"}">${escapeHtml(freshness)}</span></div>
    <div class="telemetry-meta-grid">
      ${statCard("DEVICE", device.name, device.device_id, "ID", "cyan")}
      ${statCard("LATEST SEQUENCE", String(device.latest.sequence), "Device message counter", "SQ", "violet")}
      ${statCard("MESSAGES IN RANGE", String(history.length), `${selectedRange} accepted records`, "RX", "green")}
      ${statCard("LAST RECEIVED (UTC)", new Date(device.last_seen).toISOString().replace("T", " ").replace("Z", " UTC"), "Latest bridge-accepted message", "TS", "cyan")}
    </div>
    <section class="panel telemetry-feed-panel">
      <div class="telemetry-feed-heading"><span><strong>Incoming telemetry messages</strong><small>${device.name} · newest first · latest 50 records in ${selectedRange}</small></span><span class="feed-count">${Math.min(history.length, 50)} records</span></div>
      <div class="telemetry-feed-content">${telemetryFeedTable(device, selectedRange)}</div>
    </section>
    <div class="callout"><strong>Stream and history are read-only</strong><span>Each row represents a message accepted by the security bridge. Sequence values are shown as received; rejected messages are reviewed under Security monitoring and Attack detection.</span></div>`;
}

function severityBadge(severity) {
  const allowed = ["critical", "high", "medium", "low", "info"];
  const tone = allowed.includes(String(severity).toLowerCase()) ? String(severity).toLowerCase() : "info";
  return `<span class="severity ${tone}">${escapeHtml(tone.toUpperCase())}</span>`;
}

function securityEventRows(events) {
  if (!events.length) return `<div class="empty-state compact"><strong>No recorded security events</strong><span>${isMock() ? "Synthetic fixtures are not security incidents." : "The bridge has no events in this selection."}</span></div>`;
  return `<div class="event-list">${events.map((event) => `<article class="event-row"><span class="event-mark ${escapeHtml(event.severity)}">${escapeHtml(event.category.slice(0, 2).toUpperCase())}</span><div class="event-body"><strong>${escapeHtml(event.message)}</strong><span>${escapeHtml(event.device_id)} · ${escapeHtml(formatRelative(event.timestamp))}</span></div>${severityBadge(event.severity)}</article>`).join("")}</div>`;
}

function renderSecurity() {
  const events = snapshot.security_events || [];
  const rejected = events.filter((event) => String(event.status).toUpperCase() === "REJECTED").length;
  const highSeverity = events.filter((event) => ["high", "critical"].includes(String(event.severity).toLowerCase())).length;
  const affectedDevices = new Set(events.map((event) => event.device_id).filter(Boolean)).size;
  const categories = [...new Set(events.map((event) => event.category))].sort();
  const stats = [
    statCard("TOTAL EVENTS", String(events.length), sourceWord("Synthetic examples", "Unique bridge security events"), "EV", "cyan"),
    statCard("REJECTED MESSAGES", String(rejected), "Rejected by bridge validation", "RJ", "amber"),
    statCard("HIGH / CRITICAL", String(highSeverity), "Events requiring review", "HI", "rose"),
    statCard("AFFECTED DEVICES", String(affectedDevices), "Devices represented in events", "DV", "violet"),
  ].join("");
  const rows = events.map((event) => `<tr><td class="mono">${escapeHtml(event.id)}</td><td>${escapeHtml(formatDate(event.timestamp))}</td><td><strong>${escapeHtml(event.category)}</strong><small class="table-subtext">${escapeHtml(event.message)}</small></td><td>${escapeHtml(event.device_id)}</td><td>${severityBadge(event.severity)}</td><td><span class="mock-status">${escapeHtml(event.status)}</span></td></tr>`).join("") || emptyTableRow(6, "No security events are available.");
  return `${pageHeading("Security events", "One consolidated view of bridge security events, validation detections and audit outcomes.")}
    ${isMock() ? `<div class="callout callout-violet"><strong>Synthetic security data</strong><span>These are demonstration records, not observed security incidents.</span></div>` : `<div class="callout"><strong>Detection is not confirmation</strong><span>Rejected or suspicious telemetry is a validation event for investigation; it does not by itself prove a successful attack.</span></div>`}
    <div class="kpi-grid">${stats}</div>
    ${panel("Security event records", sourceWord("One row per synthetic bridge event; duplicate detection and audit projections are not counted again.", "One row per unique bridge event; detection and audit details are consolidated into the same record."), `<div class="table-toolbar security-toolbar"><label class="search-field"><span class="sr-only">Search security events</span><input data-table-search="security-table" type="search" placeholder="Search event ID, category, device or description…"></label><label class="control-label compact-label">Category<select class="select-control" id="security-category"><option value="all">All categories</option>${categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("")}</select></label><label class="control-label compact-label">Severity<select class="select-control" id="security-severity"><option value="all">All severities</option>${["critical", "high", "medium", "low", "info"].map((severity) => `<option value="${severity}">${severity.toUpperCase()}</option>`).join("")}</select></label><span class="result-count">${events.length} unique records</span></div><div class="table-scroll security-table-scroll"><table id="security-table"><thead><tr><th>Event ID</th><th>Timestamp</th><th>Detection / event</th><th>Device / actor</th><th>Severity</th><th>Outcome</th></tr></thead><tbody>${rows}</tbody></table></div>`, "table-panel")}`;
}

function renderAnalytics() {
  if (!snapshot.devices.length) {
    return `${pageHeading("Analytics & reports", "Trend summaries calculated from available telemetry.")}<div class="empty-state"><strong>No telemetry available</strong><span>Reports will appear when the verified API returns device history.</span></div>`;
  }
  const actions = `<div class="select-actions"><label class="control-label">Period<select id="analytics-range" class="select-control">${rangeOptions()}</select></label><button class="button button-secondary" id="export-csv" type="button">Export CSV</button></div>`;
  const device = getDevice(selectedDevice);
  const history = historyInRange(device, selectedRange);
  const temperatures = history.map((point) => point.temperature_c).filter((value) => Number.isFinite(value));
  const vibrations = history.map((point) => point.vibration_rms_m_s2).filter((value) => Number.isFinite(value));
  const meanTemp = temperatures.length ? temperatures.reduce((sum, value) => sum + value, 0) / temperatures.length : null;
  const meanVib = vibrations.length ? vibrations.reduce((sum, value) => sum + value, 0) / vibrations.length : null;
  const availability = !isMock() && Number.isFinite(snapshot.analytics.availability_percent) ? `${snapshot.analytics.availability_percent.toFixed(1)}%` : "N/A";
  const sourceLabel = isMock() ? "SYNTHETIC FALLBACK" : deviceState(device);
  const securityCount = isMock() ? "—" : String(snapshot.security_events.length);
  return `${pageHeading("Analytics & reports", `${sourceLabel} · summaries for ${device.name} in ${selectedRange}`, actions)}
    <div class="analytics-summary">${statCard("AVAILABILITY", availability, "Not computed from retained uptime intervals", "UP", "green")}${statCard("MEAN TEMPERATURE", `${formatMetric(meanTemp, 2)} °C`, `${temperatures.length} sample(s) · ${selectedRange}`, "T°", "cyan")}${statCard("MEAN VIBRATION RMS", `${formatMetric(meanVib, 3)} m/s2`, `${vibrations.length} sample(s) · ${selectedRange}`, "VR", "violet")}${statCard("RECORDED SECURITY EVENTS", securityCount, isMock() ? "Synthetic examples excluded from real counts" : "Bridge-recorded snapshot events", "SC", "amber")}</div>
    <div class="toolbar-panel"><div class="select-actions"><label class="control-label">Device<select id="device-select" class="select-control">${deviceOptions()}</select></label></div><span class="subtle-note">${sourceWord("Historical readings are synthetic and do not indicate device availability.", "Historical readings are accepted by the telemetry bridge.")}</span></div>
     <div class="chart-grid-two analytics-chart-grid">${chartPanel("Temperature trend", device, "temperature_c", "#49d6c4", "°C", selectedRange)}${chartPanel("Vibration trend", device, "vibration_rms_m_s2", "#a78bfa", "m/s2", selectedRange)}</div>
    ${panel("Report data scope", "Available in this preview", `<div class="placeholder-grid"><div class="placeholder-item"><span class="metric-chip">01</span><div><strong>Telemetry trends</strong><small>Mock normalized device history</small></div></div><div class="placeholder-item"><span class="metric-chip">02</span><div><strong>Device availability</strong><small>Demo profile statistic only</small></div></div><div class="placeholder-item"><span class="metric-chip">03</span><div><strong>Security event statistics</strong><small>Mock scenario counts only</small></div></div></div>`)}`;
}

function historyInRange(device, range) {
  const hours = RANGE_HOURS[range] || 24;
  const cutoff = Date.now() - hours * 3600000;
  return device.history.filter((point) => new Date(point.timestamp).getTime() >= cutoff);
}

function renderGrafana() {
  const state = snapshot.grafana || { configured: false, available: false };
  const available = state.configured === true && state.available === true;
  const configuredDown = state.configured === true && state.available === false;
  const label = available ? "CONFIGURED · AVAILABLE" : configuredDown ? "CONFIGURED · UNAVAILABLE" : "HEALTH UNKNOWN";
  const detail = available
    ? "Grafana health check succeeded. Open a provisioned dashboard in a new tab."
    : configuredDown
      ? "Grafana is configured, but its health endpoint did not respond successfully."
      : "Grafana dashboards are provisioned; runtime health has not been verified.";
  const links = state.url && available
    ? `<nav class="grafana-links" aria-label="Grafana dashboards"><a class="button button-secondary" target="_blank" rel="noopener noreferrer" href="${escapeHtml(state.url.replace(/\/$/, ""))}/d/forgeguard-machine-a/forgeguard-e28094-machine-a-monitoring">Machine A Monitoring</a><a class="button button-secondary" target="_blank" rel="noopener noreferrer" href="${escapeHtml(state.url.replace(/\/$/, ""))}/d/forgeguard-security/forgeguard-e28094-security-monitoring">Security Monitoring</a></nav>`
    : "";
  return `${pageHeading("Grafana monitoring", "Provisioned Machine A and security dashboards with runtime health reported by the dashboard API.")}
    <div class="grafana-empty"><div class="grafana-mark" aria-hidden="true">G</div><p class="eyebrow">GRAFANA MONITORING</p><h2>${label}</h2><p>${detail}</p><div class="grafana-state"><span class="status-dot ${available ? "green" : configuredDown ? "amber" : "neutral"}"></span><span>${label}</span></div>${links}<div class="callout"><strong>Provisioned dashboards</strong><span>Machine A temperature, vibration, connectivity and freshness; bridge-recorded security and audit events. Empty or unavailable source data is not replaced with synthetic metrics.</span></div></div>`;
}

function renderSettings() {
  let pref = {};
  try { pref = JSON.parse(localStorage.getItem("forgeguard-dashboard-prefs") || "{}"); } catch (_) { pref = {}; }
  const serviceState = (patterns) => {
    const item = (snapshot.system.services || []).find((service) => patterns.test(service.name));
    if (!item) return "UNKNOWN · no health signal";
    const state = String(item.state || "").toLowerCase();
    if (/receiving|healthy|available|connected|stored/.test(state)) return `AVAILABLE · ${item.state}`;
    if (/unavailable|failed|error|not configured|waiting|not connected/.test(state)) return `UNAVAILABLE · ${item.state}`;
    return `UNKNOWN · ${item.state || "health not reported"}`;
  };
  const device = snapshot.devices[0];
  const grafanaState = snapshot.grafana?.configured ? (snapshot.grafana.available ? "AVAILABLE" : "UNAVAILABLE") : "UNKNOWN · not configured";
  const sourceState = isMock() ? "SYNTHETIC FALLBACK" : device ? deviceState(device) : "UNAVAILABLE";
  return `${pageHeading("System settings", "Read-only integration status and local preview preferences.")}
    <div class="settings-grid">
      ${panel("Device configuration", "One physical IIoT device; dashboard has no write access to device or broker settings.", `<div class="settings-list"><div><span>Machine A identity</span><strong>machine-a · Physical Device</strong></div><div><span>Hardware</span><strong>ESP32 · MPU6050 · DS18B20</strong></div><div><span>Firmware</span><strong>ForgeGuard Machine A V4</strong></div><div><span>Telemetry topic</span><strong class="mono">devices/machine-a/telemetry</strong></div><div><span>Current dashboard data</span><strong>${sourceWord("Synthetic fallback · not connected", "Verified bridge telemetry")}</strong></div><div><span>Broker endpoint</span><strong>Not configured in dashboard API</strong></div></div>`, "")}
      ${panel("Monitoring settings", "Local browser preferences only", `<label class="toggle-row"><span><strong>Compact table density</strong><small>Stored on this browser only</small></span><input id="pref-compact" type="checkbox" ${pref.compact ? "checked" : ""}><span class="toggle-ui" aria-hidden="true"></span></label><label class="toggle-row"><span><strong>Reduce chart animation</strong><small>Stored on this browser only</small></span><input id="pref-reduced-motion" type="checkbox" ${pref.reducedMotion ? "checked" : ""}><span class="toggle-ui" aria-hidden="true"></span></label>`, "")}
      ${panel("Security configuration", "Live settings have not been queried", `<div class="settings-list"><div><span>mTLS status</span><strong class="state-unknown">Not verified</strong></div><div><span>MQTT ACL state</span><strong class="state-unknown">Not connected</strong></div><div><span>API access</span><strong>Loopback-only read-only preview</strong></div><div><span>Browser database access</span><strong class="state-good">None</strong></div></div>`, "")}
      ${panel("Data retention", "No database or retention policy is queried", `<div class="settings-list"><div><span>Telemetry retention</span><strong>Unknown · live source unavailable</strong></div><div><span>Audit retention</span><strong>Unknown · live source unavailable</strong></div><div><span>Stored dashboard data</span><strong>None · API returns mock fixtures</strong></div></div>`, "")}
      ${panel("System health", "Read-only status derived from the current snapshot; missing signals remain unknown.", `<div class="settings-list"><div><span>Dashboard API</span><strong>AVAILABLE · responding to this page</strong></div><div><span>Data source</span><strong>${sourceState}</strong></div><div><span>MQTT broker</span><strong>${serviceState(/mqtt|mosquitto/i)}</strong></div><div><span>Telemetry Bridge</span><strong>${serviceState(/bridge/i)}</strong></div><div><span>Mobius oneM2M</span><strong>${serviceState(/mobius/i)}</strong></div><div><span>Node-RED</span><strong>${serviceState(/node-red|nodered/i)}</strong></div><div><span>Grafana</span><strong>${grafanaState}</strong></div><div><span>MySQL</span><strong>${serviceState(/mysql/i)}</strong></div><div><span>Last telemetry update</span><strong>${device ? escapeHtml(formatDate(device.last_seen)) : "UNKNOWN · no telemetry record"}</strong></div></div>`, "")}
    </div><p class="subtle-note" id="pref-saved" role="status" aria-live="polite">Preferences remain in this browser and do not change device configuration.</p>`;
}

function bindPageInteractions() {
  const deviceSelect = document.getElementById("device-select");
  if (deviceSelect) deviceSelect.addEventListener("change", (event) => {
    selectedDevice = event.target.value;
    renderPage();
  });
  const rangeSelect = document.getElementById("range-select");
  if (rangeSelect) rangeSelect.addEventListener("change", (event) => {
    selectedRange = event.target.value;
    renderPage();
  });
  const analyticsRange = document.getElementById("analytics-range");
  if (analyticsRange) analyticsRange.addEventListener("change", (event) => {
    selectedRange = event.target.value;
    renderPage();
  });
  document.querySelectorAll("[data-table-search]").forEach((input) => {
    input.addEventListener("input", () => filterRows(input.dataset.tableSearch, input.value));
  });
  ["security-category", "security-severity"].forEach((id) => {
    const control = document.getElementById(id);
    if (control) control.addEventListener("change", () => filterRows("security-table", document.querySelector('[data-table-search="security-table"]')?.value || ""));
  });
  const exportButton = document.getElementById("export-csv");
  if (exportButton) exportButton.addEventListener("click", exportTelemetryCsv);
  const compactToggle = document.getElementById("pref-compact");
  const motionToggle = document.getElementById("pref-reduced-motion");
  if (compactToggle || motionToggle) {
    const save = () => {
      localStorage.setItem("forgeguard-dashboard-prefs", JSON.stringify({ compact: Boolean(compactToggle?.checked), reducedMotion: Boolean(motionToggle?.checked) }));
      document.body.classList.toggle("compact-tables", Boolean(compactToggle?.checked));
      document.body.classList.toggle("reduced-motion", Boolean(motionToggle?.checked));
      const status = document.getElementById("pref-saved");
      if (status) status.textContent = "Preview preferences saved locally.";
    };
    compactToggle?.addEventListener("change", save);
    motionToggle?.addEventListener("change", save);
    document.body.classList.toggle("compact-tables", Boolean(compactToggle?.checked));
    document.body.classList.toggle("reduced-motion", Boolean(motionToggle?.checked));
  }
}

function filterRows(tableId, search) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const query = search.trim().toLowerCase();
  const category = document.getElementById("security-category")?.value || "all";
  const severity = document.getElementById("security-severity")?.value || "all";
  let visible = 0;
  table.querySelectorAll("tbody tr:not(.empty-table-row)").forEach((row) => {
    const textMatch = row.textContent.toLowerCase().includes(query);
    const categoryMatch = category === "all" || row.cells[2]?.textContent.includes(category);
    const severityMatch = severity === "all" || row.cells[4]?.textContent.trim().toLowerCase() === severity;
    row.hidden = !(textMatch && categoryMatch && severityMatch);
    if (!row.hidden) visible++;
  });
  const body = table.querySelector("tbody");
  const empty = body.querySelector(".empty-table-row");
  if (visible === 0 && !empty) body.insertAdjacentHTML("beforeend", emptyTableRow(table.querySelectorAll("thead th").length, "No records match these filters."));
  if (visible > 0 && empty) empty.remove();
}

function exportTelemetryCsv() {
  const device = getDevice(selectedDevice);
  const rows = historyInRange(device, selectedRange);
  const header = "device_id,timestamp_utc,sequence,temperature_c,vibration_rms_m_s2,machine_status,is_mock,source,temperature_unit,vibration_unit";
  const mock = isMock();
  const data = rows.map((point) => [device.device_id, point.timestamp, point.sequence, point.temperature_c, point.vibration_rms_m_s2, point.machine_status, mock, mock ? "synthetic" : "verified", "temperature_celsius", "vibration_rms_m_s2"].join(","));
  const blob = new Blob([[header, ...data].join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `forgeguard-${device.device_id}-${selectedRange}-${mock ? "synthetic" : "verified"}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function closeMobileNav() {
  document.body.classList.remove("nav-open");
  document.getElementById("mobile-menu").setAttribute("aria-expanded", "false");
  document.getElementById("mobile-backdrop").hidden = true;
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-route]");
  if (!link) return;
  event.preventDefault();
  goTo(link.getAttribute("href"));
});
window.addEventListener("popstate", () => goTo(window.location.pathname, true));
document.getElementById("refresh-button").addEventListener("click", fetchSnapshot);
// Keep freshness counters and the live status indicators synchronized with the
// physical device heartbeat without requiring a manual browser refresh.
window.setInterval(() => {
  if (!document.hidden) fetchSnapshot();
}, 5000);
document.getElementById("mobile-menu").addEventListener("click", () => {
  const open = !document.body.classList.contains("nav-open");
  document.body.classList.toggle("nav-open", open);
  document.getElementById("mobile-menu").setAttribute("aria-expanded", String(open));
  document.getElementById("mobile-backdrop").hidden = !open;
});
document.getElementById("mobile-backdrop").addEventListener("click", closeMobileNav);

document.getElementById("navigation").innerHTML = navMarkup();
currentPath = ["/attacks", "/audit"].includes(window.location.pathname) ? "/security" : NAV_ITEMS.some(([path]) => path === window.location.pathname) ? window.location.pathname : "/overview";
if (currentPath !== window.location.pathname) history.replaceState({}, "", currentPath);
document.getElementById("current-section").textContent = routeTitle();
document.getElementById("navigation").innerHTML = navMarkup();
fetchSnapshot();
