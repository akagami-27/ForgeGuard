const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "assets", "app.js"), "utf8");
const routes = ["/overview", "/machines", "/telemetry", "/security", "/attacks", "/audit", "/analytics", "/grafana", "/settings"];
const titles = ["Machine condition &amp; security overview", "Machine A · condition monitoring", "Live telemetry", "Security events", "Security events", "Security events", "Analytics &amp; reports", "Grafana monitoring", "System settings"];
const now = Date.now();
const history = Array.from({ length: 720 }, (_, index) => ({
  timestamp: new Date(now - (719 - index) * 3600000).toISOString(),
  sequence: 1000 + index,
  temperature_c: 48 + Math.sin(index / 12),
  vibration_rms_m_s2: 2 + Math.sin(index / 9) / 5,
  machine_status: "OK",
}));
const snapshot = {
  source: "mock", is_mock: true, generated_at: new Date(now).toISOString(),
  system: { mode: "DEMO", pipeline: "not_connected", pipeline_label: "Live telemetry pipeline not connected", services: [] },
  devices: [{ device_id: "machine-a", name: "Machine A", device_type: "physical", firmware: "ForgeGuard Machine A V4", connectivity: "NOT CONNECTED", sensor_status: "No live sensor state", last_seen: history.at(-1).timestamp, latest: history.at(-1), history, is_mock: true }],
  security_events: [{ id: "MOCK-SEC-001", timestamp: new Date(now).toISOString(), category: "authentication_failure", message: "Authentication scenario", severity: "medium", device_id: "machine-a", status: "DEMO ONLY", is_mock: true }],
  detections: [{ id: "MOCK-DET-001", timestamp: new Date(now).toISOString(), classification: "Replay attempt", description: "Mock fixture", severity: "high", device_id: "machine-a", incident_status: "simulated", is_mock: true }],
  audit_events: [{ id: "MOCK-AUD-001", timestamp: new Date(now).toISOString(), event_type: "device_status", description: "Heartbeat fixture", actor: "machine-a", result: "DEMO ONLY", is_mock: true }],
  analytics: { availability_percent: 98.7, incident_count: 3, retention_days: null },
  grafana: { configured: false, url: null, source: "unavailable" },
  settings: { device_configuration: "not connected", monitoring_configuration: "demo defaults", security_configuration: "not verified", retention_days: null, system_information: "mock dashboard provider" },
};

function makeElement(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id, listeners, innerHTML: "", textContent: "", value: "all", hidden: false, dataset: {},
    attributes: {}, classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
        if (shouldAdd) classes.add(name); else classes.delete(name);
        return shouldAdd;
      },
    },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(name, callback) { listeners.set(name, callback); },
    click() { listeners.get("click")?.({ target: this, preventDefault() {} }); },
  };
}

async function run() {
  const elements = new Map();
  let apiOk = true;
  const getElement = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const documentListeners = new Map();
  const downloads = [];
  let lastBlob = null;
  const row = (text, type) => ({ textContent: text, cells: [{}, {}, { textContent: type }], hidden: false });
  const rows = [row("machine-a device status demo heartbeat", "device_status"), row("machine-a authentication demo event", "authentication")];
  let emptyRow = null;
  const body = {
    querySelectorAll(selector) { return selector === "tbody tr:not(.empty-table-row)" ? rows : selector === "thead th" ? Array.from({ length: 6 }, () => ({})) : []; },
    querySelector(selector) { return selector === ".empty-table-row" ? emptyRow : null; },
    insertAdjacentHTML(_position, html) { emptyRow = { html, remove() { emptyRow = null; } }; },
  };
  const auditTable = {
    querySelectorAll(selector) { return selector === "tbody tr:not(.empty-table-row)" ? rows : selector === "thead th" ? Array.from({ length: 6 }, () => ({})) : []; },
    querySelector(selector) { return selector === "tbody" ? body : null; },
  };
  const searchInput = makeElement("audit-search");
  searchInput.dataset.tableSearch = "audit-table";
  const banner = makeElement("demo-banner");
  const document = {
    body: makeElement("body"),
    addEventListener(name, callback) { documentListeners.set(name, callback); },
    getElementById(id) {
      if (id === "audit-table") return auditTable;
      return getElement(id);
    },
    querySelector(selector) { return selector === ".demo-banner" ? banner : null; },
    querySelectorAll(selector) { return selector === "[data-table-search]" ? [searchInput] : []; },
    createElement() { const link = makeElement("download-link"); downloads.push(link); return link; },
  };
  const window = { location: { pathname: "/overview" }, addEventListener() {}, setInterval() {} };
  const historyApi = {
    pushState(_state, _title, url) { window.location.pathname = url; },
    replaceState(_state, _title, url) { window.location.pathname = url; },
  };
  const context = vm.createContext({
    document, window, history: historyApi, snapshot,
    fetch: async () => ({ ok: apiOk, status: 503, json: async () => snapshot }),
    localStorage: { getItem: () => null, setItem() {} },
    URL: { createObjectURL: () => "blob:mock", revokeObjectURL() {} },
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; lastBlob = this; } },
    console,
  });
  vm.runInContext(source, context);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const nav = getElement("navigation");
  assert.equal((nav.innerHTML.match(/data-route=/g) || []).length, 7, "sidebar should expose the seven primary navigation routes");
  for (let index = 0; index < routes.length; index++) {
    vm.runInContext(`goTo(${JSON.stringify(routes[index])})`, context);
    assert.ok(getElement("page-content").innerHTML.includes(`<h1>${titles[index]}</h1>`), `route ${routes[index]} should render its page`);
  }
  vm.runInContext('goTo("/overview")', context);
  assert.match(getElement("page-content").innerHTML, /<svg[^>]+role="img"/);
  assert.match(getElement("page-content").innerHTML, /class="chart-line"/);
  assert.match(getElement("page-content").innerHTML, /SYNTHETIC FALLBACK/);
  assert.match(getElement("page-content").innerHTML, /MPU6050 motion sensor/);
  assert.match(getElement("page-content").innerHTML, /DS18B20 temperature sensor/);
  assert.match(getElement("page-content").innerHTML, /Telemetry validation · last 24 hours/);
  assert.doesNotMatch(getElement("page-content").innerHTML, /Machine B|machine-b/);

  vm.runInContext('goTo("/machines")', context);
  assert.match(getElement("page-content").innerHTML, /SYNTHETIC FALLBACK/);
  assert.match(getElement("page-content").innerHTML, /NOT CONNECTED/);
  assert.match(getElement("page-content").innerHTML, /GPIO 21/);
  assert.match(getElement("page-content").innerHTML, /GPIO 4/);
  assert.doesNotMatch(getElement("page-content").innerHTML, /Machine B|machine-b/);

  const click = documentListeners.get("click");
  click({ target: { closest: () => ({ getAttribute: () => "/machines" }) }, preventDefault() {} });
  assert.equal(window.location.pathname, "/machines", "delegated sidebar navigation should update route");
  assert.ok(getElement("page-content").innerHTML.includes("Machine A · condition monitoring"));

  vm.runInContext('goTo("/audit")', context);
  searchInput.value = "does-not-match";
  searchInput.listeners.get("input")();
  assert.ok(rows.every((item) => item.hidden), "audit search should hide nonmatching rows");
  assert.ok(emptyRow, "audit search should show an empty-result row");
  searchInput.value = "";
  searchInput.listeners.get("input")();
  assert.ok(rows.every((item) => !item.hidden), "clearing audit search should restore rows");
  assert.equal(emptyRow, null, "empty-result row should clear when results return");

  vm.runInContext('goTo("/analytics")', context);
  getElement("export-csv").click();
  vm.runInContext("exportTelemetryCsv()", context);
  let csv = lastBlob.parts.join("");
  assert.match(csv.split("\n")[0], /timestamp_utc.*temperature_unit.*vibration_unit/);
  assert.match(csv, /,true,synthetic,temperature_celsius,vibration_rms_m_s2/);
  assert.match(downloads.at(-1).download, /synthetic\.csv$/);
  const livePoint = { ...history.at(-1), timestamp: new Date().toISOString() };
  vm.runInContext(`snapshot = {...snapshot, source:"live", is_mock:false, verified:true, devices:[{...snapshot.devices[0], history:[${JSON.stringify(livePoint)}], latest:${JSON.stringify(livePoint)}, last_seen:${JSON.stringify(livePoint.timestamp)} }]}`, context);
  vm.runInContext("exportTelemetryCsv()", context);
  csv = lastBlob.parts.join("");
  assert.match(csv, /,false,verified,temperature_celsius,vibration_rms_m_s2/);
  assert.match(downloads.at(-1).download, /verified\.csv$/);
  assert.ok(csv.includes(livePoint.timestamp), "verified export should contain the displayed UTC reading");

  vm.runInContext(`snapshot = {...snapshot, source:"synthetic", is_mock:true, verified:true, devices:[{...snapshot.devices[0], device_type:"synthetic", is_mock:true, history:[{...${JSON.stringify(livePoint)}, is_mock:true}], latest:{...${JSON.stringify(livePoint)}, is_mock:true}}]}; updateSourcePresentation(snapshot); goTo("/machines")`, context);
  assert.match(getElement("page-content").innerHTML, /SYNTHETIC TEST SOURCE/);
  assert.match(getElement("banner-title").textContent, /Synthetic pipeline test data/);
  assert.match(getElement("banner-description").textContent, /not physical sensor measurements/);

  for (const [path, title] of routes.map((route, index) => [route, titles[index]])) {
    vm.runInContext(`goTo(${JSON.stringify(path)})`, context);
    assert.ok(getElement("page-content").innerHTML.includes(title), `page renderer should load ${path}`);
  }
  vm.runInContext('snapshot.grafana = {configured:true, available:true, url:"http://127.0.0.1:3000"}; goTo("/grafana")', context);
  assert.match(getElement("page-content").innerHTML, /CONFIGURED · AVAILABLE/);
  assert.match(getElement("page-content").innerHTML, /Machine A Monitoring/);
  vm.runInContext('snapshot.grafana = {configured:true, available:false, url:"http://127.0.0.1:3000"}; goTo("/grafana")', context);
  assert.match(getElement("page-content").innerHTML, /CONFIGURED · UNAVAILABLE/);
  vm.runInContext('snapshot.grafana = {configured:false, available:false}; goTo("/grafana")', context);
  assert.match(getElement("page-content").innerHTML, /HEALTH UNKNOWN/);
  assert.doesNotMatch(getElement("page-content").innerHTML, /INTEGRATION NOT CONFIGURED/);

  apiOk = false;
  await vm.runInContext("fetchSnapshot()", context);
  assert.match(getElement("page-content").innerHTML, /Data could not be loaded/);
  console.log("Frontend smoke passed: nine routes, sidebar navigation, SVG charts, audit search, and CSV control.");
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
