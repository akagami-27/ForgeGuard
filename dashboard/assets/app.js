const NAV_ITEMS = [
  ["/overview", "Overview", "OV"],
  ["/machines", "Machine monitoring", "MM"],
  ["/telemetry", "Live telemetry", "LT"],
  ["/security", "Security monitoring", "SM"],
  ["/attacks", "Attack detection", "AD"],
  ["/audit", "Audit logs", "AL"],
  ["/analytics", "Analytics & reports", "AR"],
  ["/grafana", "Grafana monitoring", "GM"],
  ["/settings", "System settings", "SS"],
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
    <div class="nav-group-label">SECURITY</div>${group(NAV_ITEMS.slice(3, 6))}
    <div class="nav-group-label">INSIGHTS & SYSTEM</div>${group(NAV_ITEMS.slice(6))}`;
}

function routeTitle() {
  return (NAV_ITEMS.find(([path]) => path === currentPath) || NAV_ITEMS[0])[1];
}

function goTo(path, replace = false) {
  currentPath = NAV_ITEMS.some(([candidate]) => candidate === path) ? path : "/overview";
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
    "/attacks": renderAttacks,
    "/audit": renderAudit,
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
  return `<article class="stat-card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon ${tone}" aria-hidden="true">${escapeHtml(icon)}</span></div><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></article>`;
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
  return panel(title, `${device.name} · ${range} · ${sourceWord("synthetic history", "verified history")}`, chartSvg(device, metric, color, title, unit, range), "chart-panel");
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
    <td><span class="table-device"><span class="device-mini">A</span><span><strong>${escapeHtml(device.name)}</strong><small>${deviceSourceLabel(device)} · ${escapeHtml(device.device_id)}</small></span></span></td>
    <td>${formatMetric(device.latest.temperature_c, 2)} °C</td><td>${formatMetric(device.latest.vibration_rms_m_s2, 3)} m/s2</td>
    <td class="mono">${escapeHtml(device.latest.sequence)}</td><td>${escapeHtml(formatDate(device.latest.timestamp))}</td><td><span class="${isMock() ? "mock-status" : "severity low"}">${isMock() ? "MOCK OK" : escapeHtml(device.latest.machine_status)}</span></td>
  </tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Device</th><th>Temperature</th><th>Vibration RMS</th><th>Sequence</th><th>Timestamp</th><th>Status</th></tr></thead><tbody>${rows || emptyTableRow(6, "No device telemetry is available.")}</tbody></table></div>`;
}

function renderOverview() {
  const connected = snapshot.devices.filter((device) => deviceState(device) === "LIVE").length;
  const alerts = snapshot.security_events.length;
  const primaryCharts = snapshot.devices.length
    ? `<div class="chart-grid-two">${chartPanel("Temperature", getDevice("machine-a"), "temperature_c", "#49d6c4", "°C")}${chartPanel("Vibration RMS", getDevice("machine-a"), "vibration_rms_m_s2", "#a78bfa", "m/s2")}</div>`
    : `<div class="empty-state"><strong>No device data available</strong><span>Connect a verified telemetry provider to populate the overview.</span></div>`;
  return `${pageHeading("Operations overview", "A concise view of device health and security posture.")}
    <div class="kpi-grid">
      ${statCard(isMock() ? "SYNTHETIC DEVICE" : "FRESH DEVICES", String(connected).padStart(2, "0"), sourceWord("Synthetic fallback; not connected", "Verified bridge telemetry received recently"), "DV", "cyan")}
      ${statCard("LIVE PIPELINE", snapshot.system.pipeline === "connected" ? "ONLINE" : "OFFLINE", escapeHtml(snapshot.system.pipeline_label), "LP", "amber")}
      ${statCard(isMock() ? "SECURITY SCENARIOS" : "SECURITY EVENTS", String(alerts).padStart(2, "0"), sourceWord("Mock examples · not incidents", "Records returned by the verified API"), "SE", "violet")}
      ${statCard("DATA SOURCE", isMock() ? "SYNTHETIC" : (snapshot.devices.length ? "VERIFIED" : "UNAVAILABLE"), isMock() ? "Synthetic fallback data" : "Node-RED / bridge snapshot", "DS", "green")}
    </div>
    <div class="content-grid overview-grid">
      <div class="stack">
        ${panel("Telemetry snapshot", `${sourceWord("Latest synthetic readings", "Latest readings")} · UTC timestamps`, compactTelemetryTable(snapshot.devices), "table-panel")}
        ${primaryCharts}
      </div>
      <div class="stack">
        ${panel("Pipeline status", "Services inspected in the current checkout", `<div class="service-list">${snapshot.system.services.map((service) => `<div class="service-row"><span class="service-dot neutral"></span><div><strong>${escapeHtml(service.name)}</strong><small>${escapeHtml(service.state)}</small></div><span class="small-source">${escapeHtml(service.source)}</span></div>`).join("")}</div>`, "service-panel")}
        ${panel(sourceWord("Recent security scenarios", "Recent security events"), sourceWord("Synthetic examples for interface preview", "Records from the verified API"), securityEventRows(snapshot.security_events.slice(0, 3)), "")}
      </div>
    </div>`;
}

function renderMachines() {
  if (!snapshot.devices.length) {
    return `${pageHeading("Machine monitoring", "Compare machine state and review recent sensor history.")}<div class="empty-state"><strong>No device records available</strong><span>The verified dashboard API returned no devices.</span></div>`;
  }
  return `${pageHeading("Machine monitoring", "Machine A sensor measurements, status and available history.")}
    <div class="inline-notice"><span class="status-dot ${isMock() ? "amber" : "green"}"></span> ${sourceWord("Synthetic fallback readings; physical sensor connectivity is unavailable.", "Read-only snapshot of bridge-accepted telemetry.")}</div>
    <div class="device-grid">${snapshot.devices.map(deviceCard).join("")}</div>
    <div class="chart-grid-two">${snapshot.devices.map((device) => chartPanel(`${device.name} · temperature`, device, "temperature_c", "#49d6c4", "°C")).join("")}</div>
    <div class="chart-grid-two">${snapshot.devices.map((device) => chartPanel(`${device.name} · vibration RMS`, device, "vibration_rms_m_s2", "#a78bfa", "m/s2")).join("")}</div>`;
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

function renderTelemetry() {
  if (!snapshot.devices.length) {
    return `${pageHeading("Live telemetry", "Select a device to view its telemetry history.")}<div class="empty-state"><strong>No devices available</strong><span>The verified dashboard API returned no device telemetry.</span></div>`;
  }
  const device = getDevice(selectedDevice);
  const freshness = deviceState(device);
  const actions = `<div class="select-actions">${chartControls()}</div>`;
  return `${pageHeading("Live telemetry", sourceWord("Synthetic fallback history; live transport is unavailable.", "Bridge-verified telemetry history and freshness."), actions)}
    <div class="telemetry-state"><div class="telemetry-pulse"></div><div><strong>${escapeHtml(freshness)} · ${sourceWord("SYNTHETIC FALLBACK", "VERIFIED BRIDGE SNAPSHOT")}</strong><span>${sourceWord("Values are synthetic and are not physical sensor measurements.", "Readings are records accepted by the security bridge.")}</span></div><span class="${isMock() ? "mock-status" : "severity low"}">${escapeHtml(freshness)}</span></div>
    <div class="telemetry-meta-grid">
      ${statCard("PHYSICAL DEVICE", device.name, device.device_id, "ID", "cyan")}
      ${statCard("TEMPERATURE", `${formatMetric(device.latest.temperature_c, 2)} °C`, sourceWord("Synthetic fallback value", "Latest verified reading"), "T°", "cyan")}
      ${statCard("VIBRATION RMS", `${formatMetric(device.latest.vibration_rms_m_s2, 3)} m/s2`, sourceWord("Synthetic fallback value", "Latest verified reading"), "VR", "violet")}
      ${statCard("SEQUENCE / TIME", `${device.latest.sequence}`, formatDate(device.latest.timestamp), "SQ", "green")}
    </div>
    <div class="chart-grid-two large-charts">${chartPanel("Temperature", device, "temperature_c", "#49d6c4", "°C")}${chartPanel("Vibration RMS", device, "vibration_rms_m_s2", "#a78bfa", "m/s2")}</div>
    ${panel("Latest message fields", "Machine A V4 contract · synthetic fallback until verified device telemetry arrives", compactTelemetryTable([device]), "table-panel")}`;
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
  const authFailures = snapshot.security_events.filter((event) => /auth/i.test(event.category)).length;
  const certificateEvents = snapshot.security_events.filter((event) => /cert/i.test(event.category)).length;
  const unauthorized = snapshot.security_events.filter((event) => /unauthorized|access/i.test(event.category)).length;
  const stats = [
    statCard("MQTT STATUS", snapshot.system.mqtt_status || "NOT CONNECTED", sourceWord("No broker feed configured", "Status returned by dashboard API"), "MQ", "amber"),
    statCard("AUTH FAILURE EVENTS", String(authFailures).padStart(2, "0"), sourceWord("Mock scenarios only", "Records returned by dashboard API"), "AU", "rose"),
    statCard("CERTIFICATE EVENTS", String(certificateEvents).padStart(2, "0"), sourceWord("Not live TLS diagnostics", "Records returned by dashboard API"), "CA", "amber"),
    statCard("UNAUTHORIZED ACCESS", String(unauthorized).padStart(2, "0"), sourceWord("Mock scenarios only", "Records returned by dashboard API"), "AC", "violet"),
  ].join("");
  const rows = snapshot.security_events.map((event) => `<tr><td class="mono">${escapeHtml(event.id)}</td><td>${escapeHtml(formatDate(event.timestamp))}</td><td>${escapeHtml(event.category)}</td><td>${escapeHtml(event.device_id)}</td><td>${severityBadge(event.severity)}</td><td><span class="mock-status">${escapeHtml(event.status)}</span></td></tr>`).join("") || emptyTableRow(6, "No security events are available.");
  return `${pageHeading("Security monitoring", "Security events recorded by the telemetry bridge; broker authentication events appear only when recorded by an available source.")}
    <div class="kpi-grid">${stats}</div>
    ${panel("Security events", sourceWord("These examples are generated fixtures, not observed activity.", "Records returned from the verified API."), `<div class="table-toolbar"><label class="search-field"><span class="sr-only">Search security events</span><input data-table-search="security-table" type="search" placeholder="Search events, device or severity…"></label><span class="result-count">${snapshot.security_events.length} ${isMock() ? "mock records" : "records"}</span></div><div class="table-scroll"><table id="security-table"><thead><tr><th>Event ID</th><th>Timestamp</th><th>Category</th><th>Device</th><th>Severity</th><th>State</th></tr></thead><tbody>${rows}</tbody></table></div>`, "table-panel")}
    ${panel("Event source coverage", "Only events present in the verified snapshot are counted above.", `<div class="placeholder-grid"><div class="placeholder-item"><span class="service-dot neutral"></span><div><strong>Authentication outcomes</strong><small>${authFailures ? `${authFailures} recorded event(s)` : "Unavailable from current bridge event source"}</small></div></div><div class="placeholder-item"><span class="service-dot neutral"></span><div><strong>Certificate validation</strong><small>${certificateEvents ? `${certificateEvents} recorded event(s)` : "Unavailable from current bridge event source"}</small></div></div><div class="placeholder-item"><span class="service-dot neutral"></span><div><strong>Unauthorized access</strong><small>${unauthorized ? `${unauthorized} recorded event(s)` : "No matching recorded event"}</small></div></div></div>`)}`;
}

function renderAttacks() {
  const rows = snapshot.detections.map((item) => `<tr><td class="mono">${escapeHtml(item.id)}</td><td>${escapeHtml(formatDate(item.timestamp))}</td><td><strong>${escapeHtml(item.classification)}</strong><small class="table-subtext">${escapeHtml(item.description)}</small></td><td>${escapeHtml(item.device_id)}</td><td>${severityBadge(item.severity)}</td><td><span class="mock-status">${escapeHtml(item.incident_status.toUpperCase())}</span></td></tr>`).join("") || emptyTableRow(6, "No detection records are available.");
  return `${pageHeading("Attack detection", "Bridge validation detections and rejected telemetry; a detection is not proof of a confirmed attack.")}
    ${isMock() ? `<div class="callout callout-violet"><strong>Not a detection feed.</strong><span>All rows below are fixed mock fixtures. No real attacks or anomalies have been observed by this dashboard.</span></div>` : ""}
    <div class="kpi-grid">${statCard("REPLAY", String(snapshot.detections.filter((item) => /replay/i.test(item.classification)).length).padStart(2, "0"), sourceWord("Mock scenario rows", "Verified API records"), "RP", "rose")}${statCard("SPOOFING", String(snapshot.detections.filter((item) => /spoof/i.test(item.classification)).length).padStart(2, "0"), sourceWord("Mock scenario rows", "Verified API records"), "SP", "violet")}${statCard("MALFORMED", String(snapshot.detections.filter((item) => /malformed/i.test(item.classification)).length).padStart(2, "0"), sourceWord("Mock scenario rows", "Verified API records"), "MP", "amber")}${statCard("DETECTION RECORDS", String(snapshot.detections.length).padStart(2, "0"), sourceWord("Not real incidents", "Verified API records"), "IN", "cyan")}</div>
    ${panel(sourceWord("Synthetic detection examples", "Recorded bridge detections"), "Validation outcomes are indicators for investigation, not confirmed attacks.", `<div class="table-toolbar"><label class="search-field"><span class="sr-only">Search detections</span><input data-table-search="detection-table" type="search" placeholder="Search detections…"></label><span class="result-count">${snapshot.detections.length} ${isMock() ? "synthetic examples" : "recorded detections"}</span></div><div class="table-scroll"><table id="detection-table"><thead><tr><th>Record ID</th><th>Timestamp</th><th>Classification</th><th>Device</th><th>Severity</th><th>Record status</th></tr></thead><tbody>${rows}</tbody></table></div>`, "table-panel")}`;
}

function renderAudit() {
  const rows = snapshot.audit_events.map((event) => `<tr><td class="mono">${escapeHtml(event.id)}</td><td>${escapeHtml(formatDate(event.timestamp))}</td><td>${escapeHtml(event.event_type)}</td><td>${escapeHtml(event.description)}</td><td>${escapeHtml(event.actor)}</td><td><span class="mock-status">${escapeHtml(event.result)}</span></td></tr>`).join("") || emptyTableRow(6, "No audit records are available.");
  return `${pageHeading("Audit logs", "Searchable audit projections from the bridge security-event store.")}
    ${panel("Activity records", sourceWord("Synthetic fallback examples; not operational audit records.", "Records returned by the verified bridge snapshot."), `<div class="table-toolbar"><label class="search-field"><span class="sr-only">Search audit logs</span><input data-table-search="audit-table" type="search" placeholder="Search action, actor or result…"></label><label class="control-label compact-label">Event type<select class="select-control" id="audit-type"><option value="all">All types</option>${[...new Set(snapshot.audit_events.map((item) => item.event_type))].map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("")}</select></label><span class="result-count">${snapshot.audit_events.length} ${isMock() ? "synthetic records" : "bridge records"}</span></div><div class="table-scroll"><table id="audit-table"><thead><tr><th>Record ID</th><th>Timestamp</th><th>Event type</th><th>Action</th><th>Actor</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>`, "table-panel")}`;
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
    <div class="chart-grid-two">${chartPanel("Temperature trend", device, "temperature_c", "#49d6c4", "°C", selectedRange)}${chartPanel("Vibration trend", device, "vibration_rms_m_s2", "#a78bfa", "m/s2", selectedRange)}</div>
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
    ? `<nav class="grafana-links" aria-label="Grafana dashboards"><a class="button button-secondary" target="_blank" rel="noopener noreferrer" href="${escapeHtml(state.url.replace(/\/$/, ""))}/d/forgeguard-machine-a/forgeguard-machine-a-monitoring">Machine A Monitoring</a><a class="button button-secondary" target="_blank" rel="noopener noreferrer" href="${escapeHtml(state.url.replace(/\/$/, ""))}/d/forgeguard-security/forgeguard-security-monitoring">Security Monitoring</a></nav>`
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
  const auditType = document.getElementById("audit-type");
  if (auditType) auditType.addEventListener("change", () => filterRows("audit-table", document.querySelector('[data-table-search="audit-table"]')?.value || ""));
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
  const type = document.getElementById("audit-type")?.value || "all";
  let visible = 0;
  table.querySelectorAll("tbody tr:not(.empty-table-row)").forEach((row) => {
    const textMatch = row.textContent.toLowerCase().includes(query);
    const typeMatch = type === "all" || row.cells[2]?.textContent.trim() === type;
    row.hidden = !(textMatch && typeMatch);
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
document.getElementById("mobile-menu").addEventListener("click", () => {
  const open = !document.body.classList.contains("nav-open");
  document.body.classList.toggle("nav-open", open);
  document.getElementById("mobile-menu").setAttribute("aria-expanded", String(open));
  document.getElementById("mobile-backdrop").hidden = !open;
});
document.getElementById("mobile-backdrop").addEventListener("click", closeMobileNav);

document.getElementById("navigation").innerHTML = navMarkup();
currentPath = NAV_ITEMS.some(([path]) => path === window.location.pathname) ? window.location.pathname : "/overview";
if (currentPath !== window.location.pathname) history.replaceState({}, "", currentPath);
document.getElementById("current-section").textContent = routeTitle();
document.getElementById("navigation").innerHTML = navMarkup();
fetchSnapshot();
