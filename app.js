const byId = id => document.getElementById(id);
const form = byId('mission');
const results = byId('results');
const status = byId('form-status');
const areaStatus = byId('area-status');
const draw = byId('draw');
const clear = byId('clear');
const upload = byId('upload');
const grid = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query';
const faa = 'https://www.faa.gov/uas/';
const zone = 'https://faadronezone-access.faa.gov/';
let area;
let map;
let overlay;
let vertices;
let revision = 0;

function invalidate() {
  revision++;
  results.hidden = true;
  status.textContent = '';
}

function readPolygons(value) {
  const entries = value?.type === 'FeatureCollection' ? value.features : [value];
  if (!Array.isArray(entries) || !entries.length) throw Error('The file contains no polygons.');
  const polygons = entries.flatMap(entry => {
    const geometry = entry?.type === 'Feature' ? entry.geometry : entry;
    if (geometry?.type === 'Polygon') return [geometry.coordinates];
    if (geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) return geometry.coordinates;
    throw Error('Use a GeoJSON Polygon or MultiPolygon in longitude, latitude order.');
  });
  if (!polygons.length || polygons.length > 20) throw Error('Include between 1 and 20 polygons.');
  let points = 0;
  return polygons.map(polygon => {
    if (!Array.isArray(polygon) || !polygon.length) throw Error('A polygon has no rings.');
    return polygon.map((ring, index) => {
      if (!Array.isArray(ring) || ring.length < 4) throw Error('Each polygon ring needs at least three corners and a closing coordinate.');
      points += ring.length;
      if (points > 5000) throw Error('Simplify the boundary to at most 5,000 coordinates.');
      const coordinates = ring.map(point => {
        if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])
            || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) {
          throw Error('The file contains an invalid WGS 84 coordinate.');
        }
        return point.slice(0, 2);
      });
      const first = coordinates[0];
      const last = coordinates.at(-1);
      if (first[0] !== last[0] || first[1] !== last[1]) throw Error('Each polygon ring must be closed.');
      const signedArea = coordinates.slice(1).reduce((sum, point, i) => {
        const previous = coordinates[i];
        if (Math.abs(point[0] - previous[0]) > 180) throw Error('Split boundaries at the antimeridian before uploading.');
        return sum + (previous[0] - first[0]) * (point[1] - first[1])
          - (point[0] - first[0]) * (previous[1] - first[1]);
      }, 0);
      if (signedArea === 0) throw Error('Each polygon ring must enclose an area.');
      return (signedArea > 0) === (index === 0) ? coordinates.reverse() : coordinates;
    });
  });
}

function showArea(polygons, label, fit = true) {
  invalidate();
  area = polygons;
  vertices = undefined;
  draw.textContent = 'Draw area';
  clear.disabled = false;
  areaStatus.textContent = label;
  if (!map) return;
  overlay.clearLayers();
  const boundary = L.geoJSON({ type: 'MultiPolygon', coordinates: polygons }, {
    style: { color: '#006a59', weight: 3 }
  }).addTo(overlay);
  if (fit) map.fitBounds(boundary.getBounds(), { padding: [24, 24], maxZoom: 16 });
}

if (window.L) {
  map = L.map('map').setView([39.5, -98.35], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19
  }).addTo(map);
  overlay = L.layerGroup().addTo(map);
  draw.disabled = false;
  map.on('click', ({ latlng }) => {
    if (!vertices) return;
    vertices.push([latlng.wrap().lng, latlng.lat]);
    overlay.clearLayers();
    L.polyline(vertices.map(([lng, lat]) => [lat, lng]), { color: '#006a59' }).addTo(overlay);
    L.circleMarker(latlng, { radius: 4, color: '#006a59' }).addTo(overlay);
    areaStatus.textContent = vertices.length < 3 ? 'Click at least three corners.' : 'Add another corner or select Finish area.';
  });
} else {
  areaStatus.textContent = 'The map could not load. You can still upload a GeoJSON boundary.';
}

draw.addEventListener('click', () => {
  if (!vertices) {
    invalidate();
    vertices = [];
    area = undefined;
    upload.value = '';
    overlay.clearLayers();
    draw.textContent = 'Finish area';
    clear.disabled = false;
    areaStatus.textContent = 'Click the map to add at least three corners.';
    return;
  }
  try {
    if (vertices.length < 3) throw Error('Click at least three corners before finishing.');
    showArea(readPolygons({ type: 'Polygon', coordinates: [[...vertices, vertices[0]]] }), 'Map boundary selected.', false);
  } catch (error) {
    areaStatus.textContent = error.message;
  }
});

clear.addEventListener('click', () => {
  invalidate();
  area = undefined;
  vertices = undefined;
  overlay?.clearLayers();
  upload.value = '';
  draw.textContent = 'Draw area';
  clear.disabled = true;
  areaStatus.textContent = 'No flight area selected.';
});

upload.addEventListener('change', async () => {
  const file = upload.files[0];
  if (!file) return;
  clear.click();
  clear.disabled = false;
  const current = revision;
  try {
    if (file.size > 2_000_000) throw Error('Upload a GeoJSON file smaller than 2 MB.');
    const polygons = readPolygons(JSON.parse(await file.text()));
    if (revision === current) showArea(polygons, file.name);
  } catch (error) {
    if (revision === current) areaStatus.textContent = error instanceof SyntaxError ? 'The file is not valid JSON.' : error.message;
  }
});

async function fetchGrids(polygons) {
  const matches = new Map();
  for (const rings of polygons) {
    const params = new URLSearchParams({
      f: 'json', where: '1=1', inSR: '4326', geometryType: 'esriGeometryPolygon',
      spatialRel: 'esriSpatialRelIntersects', outFields: 'OBJECTID,CEILING',
      returnGeometry: 'false', geometry: JSON.stringify({ rings })
    });
    const response = await fetch(grid, { method: 'POST', body: params, signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error('Grid request failed.');
    const data = await response.json();
    if (data.error || data.exceededTransferLimit || !Array.isArray(data.features)) throw Error('Grid response was incomplete.');
    for (const { attributes } of data.features) {
      if (!Number.isFinite(attributes?.OBJECTID)) throw Error('Grid response was invalid.');
      matches.set(attributes.OBJECTID, attributes.CEILING);
    }
  }
  return [...matches.values()];
}

function renderChecklist(details, ceilings) {
  const { recreational, weight, altitude, registered, model } = details;
  const list = byId('checklist');
  list.replaceChildren();
  const add = (title, description, url, linkText) => {
    const item = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = title;
    const text = document.createElement('p');
    text.textContent = description;
    item.append(heading, text);
    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.textContent = linkText;
      item.append(link);
    }
    list.append(item);
  };

  byId('flight-summary').textContent = [model, recreational ? 'Recreational' : 'Part 107', weight + ' g', altitude + ' ft AGL'].join(' · ');
  const hasGrids = Boolean(ceilings?.length);
  const limit = hasGrids && ceilings.every(value => Number.isFinite(value) && value >= 0) ? Math.min(...ceilings) : null;
  byId('screening').textContent = hasGrids
    ? ceilings.length + ' FAA facility grid(s) intersect your flight area.' + (limit === null ? ' The lowest grid altitude could not be verified.' : ' Lowest intersecting grid altitude: ' + limit + ' ft AGL.')
    : ceilings ? 'No FAA facility grids intersected the submitted area. Airspace classification still needs verification.'
      : 'The FAA facility grid lookup could not be completed. Verify the full area in an FAA-listed airspace tool.';
  add('Verify the airspace for your entire flight', 'Check the entire boundary and planned altitude. Look for controlled and special-use airspace, security restrictions, and any flight rules that apply at the location.', faa + 'getting_started/b4ufly', 'Find an FAA-listed B4UFLY provider');

  if (altitude > 400) {
    add('Review the planned altitude before requesting authorization', recreational
      ? 'Reduce to 400 ft AGL or below for standard recreational planning. Higher flights require a separately applicable FAA provision.'
      : 'Determine whether the Part 107 structure provision applies or an altitude waiver is required. Controlled airspace authorization still applies where required.',
    'https://www.faa.gov/air_traffic/publications/aim_html/chap11_section_4.html', 'FAA airspace access rules');
  }

  if (weight >= 55 * 453.59237) {
    add('Confirm the aircraft’s operating pathway', 'This aircraft is outside the standard under-55-pound checklist. Contact the FAA to confirm the applicable operating and registration process.', faa + 'getting_started', 'FAA drone resources');
  } else {
    let route = 'If any part of the flight requires controlled airspace authorization, obtain it through LAANC where available or through FAA DroneZone as applicable.';
    if (limit !== null && altitude > limit && altitude <= 400) {
      route = recreational
        ? 'The plan exceeds the lowest intersecting grid altitude. Reduce the altitude or revise the footprint and check again. Above-grid recreational requests are unavailable through LAANC.'
        : 'The plan exceeds the lowest intersecting grid altitude. Where eligible, request LAANC further coordination or use FAA DroneZone as applicable. Confirm the route with the FAA before filing.';
    }
    add('Determine and obtain any required airspace authorization', route, faa + 'getting_started/laanc', 'FAA LAANC providers and process');
    if (recreational) {
      add('Complete TRUST', 'Pass the Recreational UAS Safety Test and carry proof. Follow an FAA-recognized community-based organization’s safety guidelines.', faa + 'recreational_flyers/knowledge_test_updates', 'FAA TRUST information');
    } else {
      add('Confirm Part 107 pilot qualifications', 'Hold a current Remote Pilot Certificate or operate under the direct supervision of a qualified remote pilot in command.', faa + 'commercial_operators/become_a_drone_pilot', 'FAA Remote Pilot Certificate requirements');
    }
    const registrationRequired = !recreational || weight > 0.55 * 453.59237;
    if (registrationRequired) {
      add(registered ? 'Verify your aircraft registration' : 'Register and mark your aircraft', 'Use the registration type for your flight purpose and carry the certificate when flying.', zone, 'FAA DroneZone');
    }
    if (registrationRequired || registered) {
      add('Confirm Remote ID compliance', 'Use a compliant aircraft or broadcast module, or confirm that the entire operation qualifies to take place in a FAA-Recognized Identification Area (FRIA).', faa + 'getting_started/remote_id', 'FAA Remote ID requirements');
    }
  }
  add('Check current restrictions and site access', 'Check TFRs and relevant NOTAMs for the flight window. Confirm rules and permissions for takeoff and landing with the land manager. Review any additional conditions for night flight, people, vehicles, or operations outside visual line of sight.', 'https://tfr.faa.gov/', 'FAA temporary flight restrictions');
  results.hidden = false;
  byId('result-heading').focus();
}

form.addEventListener('input', () => {
  invalidate();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!area) {
    status.textContent = 'Upload or draw your complete flight area first.';
    return;
  }
  const fields = new FormData(form);
  const model = fields.get('model').trim();
  if (!model) {
    status.textContent = 'Enter the drone’s make and model.';
    return;
  }
  const details = {
    recreational: fields.get('purpose') === 'recreation', model,
    weight: Number(fields.get('weight')), altitude: Number(fields.get('altitude')),
    registered: fields.has('registered')
  };
  const current = ++revision;
  status.textContent = 'Checking FAA facility grids…';
  results.hidden = true;
  let ceilings;
  try {
    ceilings = await fetchGrids(area);
  } catch {
    ceilings = null;
  }
  if (current !== revision) return;
  status.textContent = '';
  renderChecklist(details, ceilings);
});
