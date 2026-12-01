// ===============================================================
// GeoPWA · Bitácora de Exploración — app.js
// Pasos 4, 5 y 6 de la práctica + Reto de ampliación
// ===============================================================

const $ = (id) => document.getElementById(id);
const btnUbicar    = $('btn-ubicar');
const txtCoords    = $('coordenadas');
const txtEstado    = $('estado');
const txtLat       = $('dato-lat');
const txtLng       = $('dato-lng');
const txtPrecision = $('dato-precision');
const txtHora      = $('dato-hora');
const txtDistancia = $('distancia');
const btnRastrear  = $('btn-rastrear');
const btnVibrar    = $('btn-vibrar');
const listaBitacora = $('bitacora');

// Paso 6: opciones de precisión
const OPCIONES_GPS = {
  enableHighAccuracy: true, // chip GPS de alta precisión
  timeout: 10000,           // límite en ms para responder
  maximumAge: 0             // sin posiciones en caché
};
const RADIO_LLEGADA = 30;   // metros

let map = null, marcador = null, ruta = null;
let destino = null, marcadorDestino = null, zonaDestino = null, linea = null;
let watchId = null, yaVibro = false, posActual = null;

// ---------- Utilidades ----------
function nota(texto, esError = false) {
  txtEstado.textContent = texto;
  txtEstado.classList.toggle('error', esError);
}

// Formato náutico: 21°08'45.2" N
function aGMS(valor, positivo, negativo) {
  const abs = Math.abs(valor);
  const g = Math.floor(abs);
  const m = Math.floor((abs - g) * 60);
  const s = ((abs - g - m / 60) * 3600).toFixed(1);
  return `${g}°${String(m).padStart(2, '0')}'${s.padStart(4, '0')}" ${valor >= 0 ? positivo : negativo}`;
}

function horaActual() {
  return new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function anotar(lat, lng) {
  const vacio = listaBitacora.querySelector('.vacio');
  if (vacio) vacio.remove();
  const li = document.createElement('li');
  li.innerHTML = `<span>${lat.toFixed(5)}, ${lng.toFixed(5)}</span><span class="hora">${horaActual()}</span>`;
  listaBitacora.prepend(li);
}

// ---------- Mapa (Leaflet.js) ----------
const iconoYo   = L.divIcon({ className: '', html: '<div class="pin-yo"></div>', iconSize: [26, 26], iconAnchor: [13, 13] });
const iconoMeta = L.divIcon({ className: '', html: '<div class="pin-meta">✕</div>', iconSize: [34, 34], iconAnchor: [17, 17] });

// Vista inicial (UTXJ, Xicotepec de Juárez) para que el mapa se vea desde el inicio
const VISTA_INICIAL = { lat: 20.2766, lng: -97.9608, zoom: 14 };
let primeraUbicacion = true;

function iniciarMapa(lat, lng, zoom = 16) {
  map = L.map('mapa', { tap: true }).setView([lat, lng], zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  // Camino recorrido (se dibuja durante el rastreo)
  ruta = L.polyline([], { color: '#2b2118', weight: 3, dashArray: '2 6', lineCap: 'round' }).addTo(map);

  map.on('click', (e) => fijarDestino(e.latlng.lat, e.latlng.lng)); // Reto
  $('carta-vacia').classList.add('oculta');

  // En celular el contenedor cambia de tamaño (rotación, barra del navegador):
  // Leaflet necesita recalcular para no mostrar el mapa gris o cortado.
  const ajustar = () => map && map.invalidateSize();
  window.addEventListener('resize', ajustar);
  window.addEventListener('orientationchange', () => setTimeout(ajustar, 300));
  setTimeout(ajustar, 200);
}

function mostrarPosicion(latitude, longitude, accuracy, centrar = true) {
  posActual = { lat: latitude, lng: longitude };

  txtCoords.textContent = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  txtLat.textContent = aGMS(latitude, 'N', 'S');
  txtLng.textContent = aGMS(longitude, 'E', 'O');
  txtPrecision.textContent = `± ${Math.round(accuracy)} m`;
  txtHora.textContent = horaActual();

  if (!map) iniciarMapa(latitude, longitude);

  if (marcador) marcador.setLatLng([latitude, longitude]);
  else marcador = L.marker([latitude, longitude], { icon: iconoYo }).addTo(map)
    .bindPopup('Ubicación actual').openPopup();

  if (primeraUbicacion) {
    map.setView([latitude, longitude], 17);
    primeraUbicacion = false;
  } else if (centrar) {
    map.setView([latitude, longitude], map.getZoom());
  }
  actualizarDistancia();
}

// ---------- Paso 6: errores ----------
function manejarError(err) {
  btnUbicar.classList.remove('cargando');
  switch (err.code) {
    case err.PERMISSION_DENIED:    nota('Permiso denegado: habilite la ubicación en el navegador y en el sistema.', true); break;
    case err.POSITION_UNAVAILABLE: nota('Posición no disponible: sin señal satelital o de red.', true); break;
    case err.TIMEOUT:              nota('Tiempo de espera agotado. Intente de nuevo.', true); break;
    default:                       nota('Error: ' + err.message, true);
  }
  console.error('Geolocation error', err.code, err.message);
}

// ---------- Pasos 4 y 5: Geolocation API ----------
btnUbicar.addEventListener('click', () => {
  // 1. Validar soporte
  if (!('geolocation' in navigator)) return nota('Este navegador no soporta geolocalización.', true);

  btnUbicar.classList.add('cargando');
  nota('Consultando los satélites…');

  // 2. Solicitar posición
  navigator.geolocation.getCurrentPosition((pos) => {
    // 3. Extraer datos
    const { latitude, longitude, accuracy } = pos.coords;
    btnUbicar.classList.remove('cargando');
    mostrarPosicion(latitude, longitude, accuracy);
    anotar(latitude, longitude);
    nota('Posición registrada en la bitácora.');
  }, manejarError, OPCIONES_GPS);
});

// ===============================================================
// RETO: watchPosition() + vibración al llegar al destino
// ===============================================================
function distanciaMetros(a, b) { // Haversine
  const R = 6371000, rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function fijarDestino(lat, lng) {
  destino = { lat, lng };
  yaVibro = false;
  if (marcadorDestino) {
    marcadorDestino.setLatLng([lat, lng]);
    zonaDestino.setLatLng([lat, lng]);
  } else {
    zonaDestino = L.circle([lat, lng], { radius: RADIO_LLEGADA, color: '#b03024', weight: 1.5, dashArray: '4 4', fillOpacity: 0.08 }).addTo(map);
    marcadorDestino = L.marker([lat, lng], { icon: iconoMeta }).addTo(map).bindPopup('Destino');
  }
  nota(watchId === null ? 'Destino marcado. Inicie el rastreo.' : 'Destino marcado.');
  actualizarDistancia();
}

function actualizarDistancia() {
  if (!destino || !posActual) return;

  const puntos = [[posActual.lat, posActual.lng], [destino.lat, destino.lng]];
  if (linea) linea.setLatLngs(puntos);
  else linea = L.polyline(puntos, { color: '#b03024', weight: 1.5, dashArray: '8 6' }).addTo(map);

  const d = distanciaMetros(posActual, destino);
  if (d <= RADIO_LLEGADA) {
    txtDistancia.textContent = '¡Ha llegado!';
    txtDistancia.classList.add('llegada');
    if (watchId !== null && !yaVibro) {
      vibrar([300, 100, 300, 100, 300]);
      nota('Destino alcanzado.');
      yaVibro = true;
    }
  } else {
    txtDistancia.textContent = d >= 1000 ? `${(d / 1000).toFixed(2)} km` : `${Math.round(d)} m`;
    txtDistancia.classList.remove('llegada');
    yaVibro = false;
  }
}

function vibrar(patron = [200, 100, 200]) {
  if ('vibrate' in navigator) { navigator.vibrate(patron); return true; }
  return false;
}

btnVibrar.addEventListener('click', () => {
  if (!vibrar()) nota('La Vibration API no está disponible aquí (PC o iPhone).', true);
});

btnRastrear.addEventListener('click', () => {
  if (!('geolocation' in navigator)) return nota('Este navegador no soporta geolocalización.', true);

  if (watchId !== null) { // detener
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    btnRastrear.classList.remove('activo');
    btnRastrear.textContent = '▶ Iniciar rastreo';
    nota('Rastreo detenido.');
    return;
  }

  watchId = navigator.geolocation.watchPosition((pos) => {
    const { latitude, longitude, accuracy } = pos.coords;
    mostrarPosicion(latitude, longitude, accuracy, true);
    ruta.addLatLng([latitude, longitude]);
    anotar(latitude, longitude);
  }, manejarError, OPCIONES_GPS);

  btnRastrear.classList.add('activo');
  btnRastrear.textContent = '■ Detener rastreo';
  nota('Rastreo continuo en curso…');
});

$('radio-txt').textContent = RADIO_LLEGADA;

// ===============================================================
// Instalación de la PWA (botón + instrucciones)
// ===============================================================
const btnInstalar = $('btn-instalar');
const ayudaInstalar = $('ayuda-instalar');
let eventoInstalar = null;

const yaInstalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

if (yaInstalada) {
  ayudaInstalar.textContent = '✓ La app ya está instalada en este dispositivo.';
} else if (esIOS) {
  ayudaInstalar.textContent = 'En iPhone: abra en Safari, toque Compartir y luego «Agregar a pantalla de inicio».';
} else {
  ayudaInstalar.textContent = 'En Android: abra en Chrome y use el botón o el menú ⋮ → «Instalar app».';
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  eventoInstalar = e;
  btnInstalar.hidden = false;
});

btnInstalar.addEventListener('click', async () => {
  if (!eventoInstalar) return;
  eventoInstalar.prompt();
  const { outcome } = await eventoInstalar.userChoice;
  if (outcome === 'accepted') btnInstalar.hidden = true;
  eventoInstalar = null;
});

window.addEventListener('appinstalled', () => {
  btnInstalar.hidden = true;
  ayudaInstalar.textContent = '✓ App instalada. Búsquela en su pantalla de inicio.';
});

// Mostrar el mapa desde que carga la página
iniciarMapa(VISTA_INICIAL.lat, VISTA_INICIAL.lng, VISTA_INICIAL.zoom);

// ===============================================================
// Paso 7: registro del Service Worker
// ===============================================================
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => console.log('Service Worker registrado:', reg.scope))
      .catch((err) => console.error('Error al registrar el SW:', err));
  });
}
