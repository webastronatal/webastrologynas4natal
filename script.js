import { getIana } from 'https://unpkg.com/tz-lookup@6.0.2/tz.js?module';

const form = document.getElementById('natalForm');
const resultArea = document.getElementById('result-area');
const statusEl = document.getElementById('status');
const paper = document.getElementById('paper');
const planetDetails = document.getElementById('planet-details');

form.addEventListener('submit', async (e) => {
  e.preventDefault();

  // Mostrar el área de resultado (debajo del formulario)
  resultArea.classList.remove('hidden');
  statusEl.textContent = 'Obteniendo coordenadas...';
  planetDetails.innerHTML = '';

  const fecha = document.getElementById('fecha').value;
  const hora = document.getElementById('hora').value;
  const lugar = document.getElementById('lugar').value.trim();

  if (!fecha || !hora || !lugar) {
    statusEl.textContent = 'Completa todos los campos';
    return;
  }

  const [year, month, day] = fecha.split('-').map(Number);
  const [hour, min] = hora.split(':').map(Number);
  const sec = 0;

  // 1. Geocodificación (Nominatim - gratuito, sin clave)
  let lat, lon;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(lugar)}`,
      { headers: { 'User-Agent': 'CartaNatalApp/1.0 (tuemail@example.com)' } }
    );
    const json = await res.json();
    if (!json.length) throw new Error();
    lat = parseFloat(json[0].lat);
    lon = parseFloat(json[0].lon);
  } catch {
    statusEl.textContent = 'No se encontró el lugar. Ej: "Bogotá, Colombia"';
    return;
  }

  statusEl.textContent = 'Calculando hora UTC...';

  // 2. Zona horaria + UTC real
  let tzName;
  try {
    tzName = getIana(lat, lon) || 'UTC';
  } catch {
    tzName = 'UTC';
  }

  const localStr = `${year}-${month.toString().padStart(2,'0')}-${day.toString().padStart(2,'0')}T${hour.toString().padStart(2,'0')}:${min.toString().padStart(2,'0')}:00`;
  const localDate = new Date(localStr);

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tzName,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });

  const parts = fmt.formatToParts(localDate).reduce((acc, p) => {
    if (p.type !== 'literal') acc[p.type] = p.value;
    return acc;
  }, {});

  const localISO = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const localMs = +new Date(localISO);
  const utcMs = +new Date(localDate.toLocaleString('en-US', { timeZone: 'UTC' }));
  const offsetMs = utcMs - localMs;

  const utc = new Date(localMs + offsetMs);
  const utcStr = `${utc.getUTCFullYear()}-${(utc.getUTCMonth()+1).toString().padStart(2,'0')}-${utc.getUTCDate().toString().padStart(2,'0')}`;

  const jd = julday(utc.getUTCFullYear(), utc.getUTCMonth()+1, utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds());

  statusEl.textContent = 'Consultando posiciones planetarias (NASA JPL)...';

  // 3. Posiciones planetarias
  const planetsMap = {
    Sun: '10', Moon: '301', Mercury: '199', Venus: '299', Mars: '499',
    Jupiter: '599', Saturn: '699', Uranus: '799', Neptune: '899', Pluto: '999'
  };

  const data = { planets: {}, cusps: [] };

  try {
    for (const [name, id] of Object.entries(planetsMap)) {
      const url = `https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='${id}'&OBJ_DATA='NO'&MAKE_EPHEM='YES'&EPHEM_TYPE='OBSERVER'&CENTER='500@399'&START_TIME='${utcStr}'&STOP_TIME='${utcStr}'&STEP_SIZE='1d'&QUANTITIES='9'`;
      const res = await fetch(url);
      const text = await res.text();
      const match = text.match(/ObsEcLon\s*=\s*([-+]?\d+\.\d+)/);
      if (match) {
        let pos = parseFloat(match[1]) % 360;
        if (pos < 0) pos += 360;
        data.planets[name] = [pos];
      }
    }
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Error al consultar posiciones planetarias';
    return;
  }

  // 4. Casas Plácidus
  data.cusps = calculatePlacidusCusps(jd, lat, lon);

  // Añadir ángulos para aspectos
  data.planets.Asc = [data.cusps[0]];
  data.planets.MC  = [data.cusps[9]];
  data.planets.IC  = [data.cusps[3]];
  data.planets.DC  = [data.cusps[6]];

  statusEl.textContent = 'Generando rueda astrológica...';

  const size = Math.max(300, Math.min(720, window.innerWidth * 0.92));
  paper.innerHTML = '';

  try {
    const chart = new AstroChart.Chart('paper', size, size, {
      SYMBOL_SCALE: 1.1,
      COLOR_ARIES: "#FF4500",
      orbs: {
        conjunction: 10,
        opposition: 10,
        trine: 6,
        square: 6,
        sextile: 6,
        semisextile: 3,
        semisquare: 3,
        sesquiquadrate: 3,
        quincunx: 3
      }
    });

    const radix = chart.radix(data);
    radix.aspects();

    statusEl.textContent = 'Carta generada';
    setTimeout(() => statusEl.style.display = 'none', 2000);

  } catch (err) {
    console.error('Error al dibujar:', err);
    statusEl.textContent = 'No se pudo generar la rueda astrológica (ver consola)';
  }

  // Lista de posiciones
  const signs = ['Aries','Tauro','Géminis','Cáncer','Leo','Virgo','Libra','Escorpio','Sagitario','Capricornio','Acuario','Piscis'];

  planetDetails.innerHTML = '';
  for (const [planet, [deg]] of Object.entries(data.planets)) {
    if (['Asc','MC','IC','DC'].includes(planet)) continue;
    const signIndex = Math.floor(deg / 30);
    const signDeg = Math.floor(deg % 30);
    const signMin = Math.round((deg % 30 - signDeg) * 60);
    const li = document.createElement('li');
    li.textContent = `${planet.padEnd(8)} ${signs[signIndex]} ${signDeg}°${signMin.toString().padStart(2,'0')}'`;
    planetDetails.appendChild(li);
  }
});

// Funciones auxiliares (julday + Plácidus) ────────────────────────────────────
function julday(year, month, day, hour = 0, min = 0, sec = 0) {
  if (month < 3) { year--; month += 12; }
  const a = Math.floor(year / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + b - 1524.5 + (hour + min/60 + sec/3600)/24;
}

function gmst(jd) {
  const d = jd - 2451545.0;
  let t = d / 36525;
  let theta = 6.697374558 + 2400.051336 * t + 0.000025862 * t * t;
  theta += (jd % 1) * 24;
  theta %= 24;
  if (theta < 0) theta += 24;
  return theta;
}

function obliquity(jd) {
  const t = (jd - 2451545) / 36525;
  return 23.4392911 - 0.013004167 * t - 0.00000016388 * t * t + 0.0000005036 * t * t * t;
}

function DSA(d, phi) {
  const rad = Math.PI / 180;
  const arg = -Math.tan(phi * rad) * Math.tan(d * rad);
  if (Math.abs(arg) > 1) return NaN;
  return Math.acos(arg) / rad;
}

function getEclLong(ra, e) {
  const rad = Math.PI / 180;
  const cosE = Math.cos(e * rad);
  const tanRa = Math.tan(ra * rad);
  let l = Math.atan(tanRa / cosE) / rad;
  if (l < 0) l += 180;
  if (ra > 180) l += 180;
  l = (l % 360 + 360) % 360;
  return l;
}

function ecliptic_declination(ra, e) {
  const l = getEclLong(ra, e);
  return Math.asin(Math.sin(e * Math.PI / 180) * Math.sin(l * Math.PI / 180)) * 180 / Math.PI;
}

function getCuspRA(ramc, phi, e, f) {
  const tolerance = 0.01;
  let dsa = DSA(0, phi);
  let r = (ramc - f * dsa + 360) % 360;
  let d = ecliptic_declination(r, e);
  let prevR = r;
  let iterations = 0;
  while (iterations < 50) {
    dsa = DSA(d, phi);
    if (isNaN(dsa)) dsa = 90;
    r = (ramc - f * dsa + 360) % 360;
    d = ecliptic_declination(r, e);
    if (Math.abs(r - prevR) < tolerance) break;
    prevR = r;
    iterations++;
  }
  return r;
}

function getCuspLong(ramc, phi, e, f) {
  const ra = getCuspRA(ramc, phi, e, f);
  return getEclLong(ra, e);
}

function getASC(ramc, phi, e) {
  const rad = Math.PI / 180;
  const sinRamc = Math.sin(ramc * rad);
  const cosRamc = Math.cos(ramc * rad);
  const sinE = Math.sin(e * rad);
  const cosE = Math.cos(e * rad);
  const tanPhi = Math.tan(phi * rad);
  const x = cosRamc;
  const y = sinRamc * cosE + tanPhi * sinE;
  let asc = Math.atan(x / y) / rad;
  if (y < 0) asc += 180;
  if (asc < 0) asc += 360;
  asc %= 360;
  return asc;
}

function calculatePlacidusCusps(jd, lat, lon) {
  const gmstHours = gmst(jd);
  const lst = (gmstHours + lon / 15) % 24;
  const ramc = (lst * 15) % 360;

  const e = obliquity(jd);

  const mc = getEclLong(ramc, e);
  const asc = getASC(ramc, lat, e);

  const cusp11 = getCuspLong(ramc, lat, e, 2/3);
  const cusp12 = getCuspLong(ramc, lat, e, 1/3);

  const cusp2_neg = getCuspLong(ramc, -lat, e, 1/3);
  const cusp3_neg = getCuspLong(ramc, -lat, e, 2/3);

  const cusp2 = (cusp2_neg + 180) % 360;
  const cusp3 = (cusp3_neg + 180) % 360;

  return [asc, cusp2, cusp3, (mc + 180) % 360, (cusp11 + 180) % 360, (cusp12 + 180) % 360, (asc + 180) % 360, (cusp2 + 180) % 360, (cusp3 + 180) % 360, mc, cusp11, cusp12];
}