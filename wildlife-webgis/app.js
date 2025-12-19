// ------------------------------
// 0) Map + basemaps
// ------------------------------
const HOME_VIEW = { center: [2.25, 31.7], zoom: 9 };

const map = L.map("map").setView(HOME_VIEW.center, HOME_VIEW.zoom);

const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

const esriSat = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, attribution: "Tiles &copy; Esri" }
);

L.control.layers({ "OpenStreetMap": osm, "Esri Satellite": esriSat }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

// ------------------------------
// Data in memory + layers
// ------------------------------
let rawSightingsFC = null;     // loaded file (as-is)
let fixedBaseFC = null;        // corrected to Point geometry
let localReportsFC = null;     // localStorage points (Point geometry)
let mergedFC = null;           // fixedBaseFC + localReportsFC

let clusterGroup = L.markerClusterGroup();
map.addLayer(clusterGroup);

let legendControl = null;
let legendVisible = true;

// ------------------------------
// 22 species → unique colours
// ------------------------------
const SPECIES_COLORS = {
  "African Elephant": "#e6194b",
  "Cape Buffalo": "#3cb44b",
  "Rothschild’s Giraffe": "#ffe119",
  "Uganda Kob": "#4363d8",
  "Jackson’s Hartebeest (Lelwel Hartebeest)": "#f58231",
  "Bohor Reedbuck": "#911eb4",
  "Bushbuck": "#46f0f0",
  "Defassa Waterbuck": "#f032e6",
  "Oribi": "#bcf60c",
  "Warthog": "#fabebe",
  "Hippopotamus": "#008080",
  "Lion": "#e6beff",
  "Leopard": "#9a6324",
  "Spotted Hyena": "#fffac8",
  "Chimpanzee": "#800000",
  "Olive Baboon": "#aaffc3",
  "Vervet Monkey": "#808000",
  "Patas Monkey": "#ffd8b1",
  "Black-and-white Colobus Monkey": "#000075",
  "Red-tailed Monkey": "#808080",
  "Blue Monkey": "#a9a9ff",
  "Bush Pig": "#ff1493"
};

function normalizeSpeciesName(name = "") {
  return String(name).replace(/\s+/g, " ").trim();
}
function speciesColor(speciesName = "") {
  const key = normalizeSpeciesName(speciesName);
  return SPECIES_COLORS[key] || "#1f78b4";
}

// ------------------------------
// Fix geometry:null → Point using Latitude/Longitude
// ------------------------------
function toPointFeatureCollection(fc) {
  return {
    type: "FeatureCollection",
    features: (fc.features || [])
      .filter(f => f?.properties?.Latitude != null && f?.properties?.Longitude != null)
      .map(f => {
        const lat = Number(f.properties.Latitude);
        const lon = Number(f.properties.Longitude);

        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: [lon, lat] },
          properties: f.properties
        };
      })
  };
}

// ------------------------------
// Local storage (reports)
// ------------------------------
const LS_KEY = "murchison_wildlife_reports_v1";

function loadLocalReports() {
  const raw = localStorage.getItem(LS_KEY);
  if (!raw) {
    localReportsFC = { type: "FeatureCollection", features: [] };
    return;
  }
  try {
    localReportsFC = JSON.parse(raw);
    if (!localReportsFC?.features) localReportsFC = { type: "FeatureCollection", features: [] };
  } catch {
    localReportsFC = { type: "FeatureCollection", features: [] };
  }
}

function saveLocalReports() {
  localStorage.setItem(LS_KEY, JSON.stringify(localReportsFC));
}

function mergeDatasets() {
  mergedFC = {
    type: "FeatureCollection",
    features: [
      ...(fixedBaseFC?.features || []),
      ...(localReportsFC?.features || [])
    ]
  };
}

// ------------------------------
// UI elements
// ------------------------------
const speciesFilterEl = document.getElementById("speciesFilter");
const searchBoxEl = document.getElementById("searchBox");
const clearBtn = document.getElementById("clearBtn");
const toggleLegendBtn = document.getElementById("toggleLegendBtn");
const exportGeojsonBtn = document.getElementById("exportGeojsonBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const toggleTableBtn = document.getElementById("toggleTableBtn");
const tableWrap = document.getElementById("tableWrap");

const toggleFormBtn = document.getElementById("toggleFormBtn");
const reportPanel = document.getElementById("reportPanel");
const closeFormBtn = document.getElementById("closeFormBtn");
const useMyLocationBtn = document.getElementById("useMyLocationBtn");
const submitReportBtn = document.getElementById("submitReportBtn");

const rSpecies = document.getElementById("rSpecies");
const rGroup = document.getElementById("rGroup");
const rDate = document.getElementById("rDate");
const rTime = document.getElementById("rTime");
const rObserver = document.getElementById("rObserver");
const rPhoto = document.getElementById("rPhoto");
const rNotes = document.getElementById("rNotes");

let tempReportLatLng = null;

// ------------------------------
// Legend
// ------------------------------
function addLegend() {
  if (legendControl) return;

  legendControl = L.control({ position: "bottomright" });
  legendControl.onAdd = function () {
    const div = L.DomUtil.create("div", "legend");
    div.innerHTML = `<div class="legend-title">Species Legend</div>`;

    const rows = Object.keys(SPECIES_COLORS).map(name => `
      <div class="legend-row">
        <span class="legend-swatch" style="background:${SPECIES_COLORS[name]}"></span>
        <span>${name}</span>
      </div>
    `).join("");

    div.innerHTML += rows;

    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    return div;
  };

  legendControl.addTo(map);
}

function setLegendVisible(show) {
  legendVisible = show;
  if (!legendControl) return;
  const el = document.querySelector(".legend");
  if (el) el.style.display = show ? "block" : "none";
}

// ------------------------------
// Rendering (cluster + popups)
// ------------------------------
function makePopupHTML(p) {
  const species = normalizeSpeciesName(p.Species ?? "N/A");
  const date = p.Date ?? "N/A";
  const time = p.time ?? p.Time ?? "N/A";
  const observer = p.Observer_name ?? "N/A";
  const groupSize = p.Group_size ?? "N/A";
  const notes = p.Notes ?? "N/A";

  const photoHTML = p.Photo
    ? `<br/><b>Photo:</b> <a href="${p.Photo}" target="_blank" rel="noopener">Open photo</a>`
    : "";

  return `
    <b>Species:</b> ${species}<br/>
    <b>Date:</b> ${date}<br/>
    <b>Time:</b> ${time}<br/>
    <b>Observer:</b> ${observer}<br/>
    <b>Group size:</b> ${groupSize}<br/>
    <b>Notes:</b> ${notes}
    ${photoHTML}
  `;
}

function renderOnMap(fc) {
  clusterGroup.clearLayers();

  const layers = L.geoJSON(fc, {
    pointToLayer: (feature, latlng) => {
      const p = feature.properties || {};
      const col = speciesColor(p.Species);
      return L.circleMarker(latlng, {
        radius: 8,
        fillColor: col,
        color: col,
        weight: 2,
        opacity: 1,
        fillOpacity: 0.85
      });
    },
    onEachFeature: (feature, layer) => {
      const p = feature.properties || {};
      layer.bindPopup(makePopupHTML(p));
      // store reference for table click -> zoom
      layer._featureId = feature.properties?._id || null;
    }
  });

  clusterGroup.addLayer(layers);

  // zoom to visible points
  const all = clusterGroup.getLayers();
  if (all.length > 0) {
    const bounds = L.featureGroup(all).getBounds();
    map.fitBounds(bounds, { padding: [20, 20], maxZoom: 12 });
  }
}

// ------------------------------
// Filtering + search
// ------------------------------
function applyFilters() {
  const selectedSpecies = speciesFilterEl.value; // "ALL" or exact species name
  const q = searchBoxEl.value.trim().toLowerCase();

  const filtered = {
    type: "FeatureCollection",
    features: (mergedFC.features || []).filter(f => {
      const p = f.properties || {};
      const sp = normalizeSpeciesName(p.Species || "");
      const obs = String(p.Observer_name || "").toLowerCase();
      const spLower = sp.toLowerCase();

      const speciesOk = (selectedSpecies === "ALL") || (sp === selectedSpecies);
      const searchOk = !q || spLower.includes(q) || obs.includes(q);

      return speciesOk && searchOk;
    })
  };

  renderOnMap(filtered);
  renderTable(filtered);
}

// ------------------------------
// Table view (click row -> zoom to point)
// ------------------------------
function renderTable(fc) {
  const rows = (fc.features || []).map((f, idx) => {
    const p = f.properties || {};
    const sp = normalizeSpeciesName(p.Species || "N/A");
    const obs = p.Observer_name || "N/A";
    const date = p.Date || "N/A";

    return `
      <tr data-idx="${idx}">
        <td>${sp}</td>
        <td>${date}</td>
        <td>${obs}</td>
      </tr>
    `;
  }).join("");

  tableWrap.innerHTML = `
    <table>
      <thead>
        <tr><th>Species</th><th>Date</th><th>Observer</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  // row click -> zoom to feature
  const tbody = tableWrap.querySelector("tbody");
  if (!tbody) return;

  tbody.querySelectorAll("tr").forEach(tr => {
    tr.addEventListener("click", () => {
      const idx = Number(tr.dataset.idx);
      const f = fc.features[idx];
      if (!f?.geometry?.coordinates) return;

      const [lon, lat] = f.geometry.coordinates;
      map.setView([lat, lon], 14);

      // open popup if we can find a matching layer nearby
      // (cluster may not expose exact layer easily; this is a simple approach)
      L.popup()
        .setLatLng([lat, lon])
        .setContent(makePopupHTML(f.properties || {}))
        .openOn(map);
    });
  });
}

// ------------------------------
// Export (CSV + GeoJSON)
// ------------------------------
function downloadText(filename, text, mime="application/json") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function exportGeoJSON() {
  downloadText("wildlife_sightings_export.geojson", JSON.stringify(mergedFC, null, 2));
}

function exportCSV() {
  const cols = ["Species","Group_size","Latitude","Longitude","Date","time","Observer_name","Photo","Notes"];
  const lines = [cols.join(",")];

  (mergedFC.features || []).forEach(f => {
    const p = f.properties || {};
    const coords = f.geometry?.coordinates || [null, null];
    const lon = coords[0];
    const lat = coords[1];

    const row = [
      normalizeSpeciesName(p.Species || ""),
      p.Group_size || "",
      lat ?? "",
      lon ?? "",
      p.Date || "",
      (p.time || p.Time || ""),
      p.Observer_name || "",
      p.Photo || "",
      (p.Notes || "").toString().replace(/\n/g, " ")
    ].map(v => `"${String(v).replace(/"/g, '""')}"`);

    lines.push(row.join(","));
  });

  downloadText("wildlife_sightings_export.csv", lines.join("\n"), "text/csv");
}

// ------------------------------
// Reporting (local only)
// ------------------------------
function openForm(show) {
  reportPanel.style.display = show ? "block" : "none";
}

function clearForm() {
  rSpecies.value = "";
  rGroup.value = "";
  rDate.value = "";
  rTime.value = "";
  rObserver.value = "";
  rPhoto.value = "";
  rNotes.value = "";
  tempReportLatLng = null;
}

function useMyLocation() {
  map.locate({ setView: true, maxZoom: 14, enableHighAccuracy: true });
}
map.on("locationfound", (e) => {
  tempReportLatLng = e.latlng;
  alert(`Location captured:\nLat ${e.latlng.lat.toFixed(6)}, Lon ${e.latlng.lng.toFixed(6)}`);
});
map.on("locationerror", () => alert("Location access denied or unavailable."));

function submitReport() {
  const sp = normalizeSpeciesName(rSpecies.value);
  if (!sp) return alert("Please enter Species.");
  if (!tempReportLatLng) return alert("Click 'Use my location' to capture coordinates.");

  const feat = {
    type: "Feature",
    geometry: { type: "Point", coordinates: [tempReportLatLng.lng, tempReportLatLng.lat] },
    properties: {
      _id: crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()),
      Species: sp,
      Group_size: rGroup.value || "",
      Date: rDate.value || "",
      time: rTime.value || "",
      Observer_name: rObserver.value || "",
      Photo: rPhoto.value || "",
      Notes: rNotes.value || "",
      Latitude: tempReportLatLng.lat,
      Longitude: tempReportLatLng.lng,
      _source: "local"
    }
  };

  localReportsFC.features.push(feat);
  saveLocalReports();

  mergeDatasets();
  populateSpeciesDropdown(); // in case new species name added
  applyFilters();

  alert("Saved locally. You can export GeoJSON/CSV.");
  clearForm();
  openForm(false);
}

// ------------------------------
// Dropdown population (from data)
// ------------------------------
function populateSpeciesDropdown() {
  const set = new Set();

  (mergedFC.features || []).forEach(f => {
    const sp = normalizeSpeciesName(f.properties?.Species || "");
    if (sp) set.add(sp);
  });

  // Build options sorted alphabetically
  const list = Array.from(set).sort((a,b) => a.localeCompare(b));

  // Keep current selection
  const current = speciesFilterEl.value || "ALL";

  speciesFilterEl.innerHTML = `<option value="ALL">All species</option>` +
    list.map(sp => `<option value="${sp}">${sp}</option>`).join("");

  // Restore selection if exists
  if (list.includes(current)) speciesFilterEl.value = current;
  else speciesFilterEl.value = "ALL";
}

// ------------------------------
// Events
// ------------------------------
speciesFilterEl.addEventListener("change", applyFilters);
searchBoxEl.addEventListener("input", applyFilters);

clearBtn.addEventListener("click", () => {
  speciesFilterEl.value = "ALL";
  searchBoxEl.value = "";
  applyFilters();
});

toggleLegendBtn.addEventListener("click", () => {
  setLegendVisible(!legendVisible);
});

exportGeojsonBtn.addEventListener("click", exportGeoJSON);
exportCsvBtn.addEventListener("click", exportCSV);

toggleTableBtn.addEventListener("click", () => {
  const panel = document.getElementById("tablePanel");
  const isHidden = panel.style.display === "none";
  panel.style.display = isHidden ? "block" : "none";
  toggleTableBtn.textContent = isHidden ? "Hide" : "Show";
});

toggleFormBtn.addEventListener("click", () => openForm(true));
closeFormBtn.addEventListener("click", () => { openForm(false); clearForm(); });
useMyLocationBtn.addEventListener("click", useMyLocation);
submitReportBtn.addEventListener("click", submitReport);

// ------------------------------
// Init (load file + local + render)
// ------------------------------
async function init() {
  try {
    // Your file in /data/
    const res = await fetch("data/wildlife_sightings_murchison.json");
    if (!res.ok) throw new Error(`Data not found. HTTP status: ${res.status}`);

    rawSightingsFC = await res.json();
    fixedBaseFC = toPointFeatureCollection(rawSightingsFC);

    loadLocalReports();
    mergeDatasets();

    // Legend + initial render
    addLegend();
    setLegendVisible(true);

    populateSpeciesDropdown();
    applyFilters();

  } catch (err) {
    console.error(err);
    alert(
      "Could not load wildlife sightings.\n\n" +
      "Check:\n1) File is inside /data/\n2) Filename matches\n3) Live Server running"
    );
  }
}

init();
