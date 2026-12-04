import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { isValidCoordinate } from '../lib/accountability.js';

const STATUS_PIN_COLORS = {
  submitted: '#64748b',
  assigned: '#d97706',
  accepted: '#0284c7',
  in_progress: '#4f46e5',
  awaiting_verification: '#0d9488',
  closed: '#059669',
  disputed: '#e11d48',
  escalated: '#dc2626',
};

function sanitizePinColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())
    ? color.trim()
    : '#0f2942';
}

function createPinIcon(color = '#0f2942', label = '') {
  const el = document.createElement('div');
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.width = '24px';
  el.style.height = '24px';
  el.style.borderRadius = '9999px';
  el.style.background = sanitizePinColor(color);
  el.style.border = '3px solid #ffffff';
  el.style.boxShadow = '0 2px 8px rgba(15,41,66,0.35)';
  el.style.color = '#ffffff';
  el.style.fontSize = '10px';
  el.style.fontWeight = '700';

  if (label !== null && label !== undefined && String(label).length > 0) {
    el.textContent = String(label);
  }

  return L.divIcon({
    className: 'civicloop-pin',
    html: el,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

function buildTextPopup(text) {
  const container = document.createElement('div');
  container.textContent = text == null ? '' : String(text);
  return container;
}

function buildMarkerPopup(marker) {
  if (!marker) return null;

  const popup = marker.popup;
  if (popup && typeof popup === 'object') {
    const container = document.createElement('div');
    let hasContent = false;

    if (popup.trackingCode) {
      const strong = document.createElement('strong');
      strong.textContent = String(popup.trackingCode);
      container.appendChild(strong);
      hasContent = true;
    }

    if (popup.category) {
      const prefix = hasContent ? ` (${popup.category})` : String(popup.category);
      container.appendChild(document.createTextNode(prefix));
      hasContent = true;
    }

    if (popup.title) {
      if (hasContent) container.appendChild(document.createElement('br'));
      const titleSpan = document.createElement('span');
      titleSpan.textContent = String(popup.title);
      container.appendChild(titleSpan);
      hasContent = true;
    }

    if (popup.locationText) {
      if (hasContent) container.appendChild(document.createElement('br'));
      const locSpan = document.createElement('span');
      locSpan.textContent = String(popup.locationText);
      container.appendChild(locSpan);
      hasContent = true;
    }

    if (popup.status) {
      if (hasContent) container.appendChild(document.createElement('br'));
      const em = document.createElement('em');
      em.textContent = `Status: ${popup.status}`;
      container.appendChild(em);
      hasContent = true;
    }

    if (Array.isArray(popup.lines)) {
      popup.lines.forEach((line) => {
        if (line === null || line === undefined || line === '') return;
        if (hasContent) container.appendChild(document.createElement('br'));
        const span = document.createElement('span');
        span.textContent = String(line);
        container.appendChild(span);
        hasContent = true;
      });
    }

    return hasContent ? container : null;
  }

  if (typeof popup === 'string' && popup.length > 0) {
    return buildTextPopup(popup);
  }

  if (typeof marker.popupText === 'string' && marker.popupText.length > 0) {
    return buildTextPopup(marker.popupText);
  }

  return null;
}

export default function LeafletMap({
  center = [12.9784, 77.615],
  zoom = 13,
  markers = [],
  circles = [],
  pickerPosition = null,
  onPickPosition = null,
  heightClass = 'h-72',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const onPickRef = useRef(onPickPosition);

  useEffect(() => {
    onPickRef.current = onPickPosition;
  }, [onPickPosition]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center,
      zoom,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);

    map.on('click', (event) => {
      if (onPickRef.current) {
        onPickRef.current({
          lat: Number(event.latlng.lat.toFixed(6)),
          lng: Number(event.latlng.lng.toFixed(6)),
        });
      }
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (pickerPosition && isValidCoordinate(pickerPosition.lat) && isValidCoordinate(pickerPosition.lng)) {
      const pos = [Number(pickerPosition.lat), Number(pickerPosition.lng)];
      L.marker(pos, { icon: createPinIcon('#0d9488', '•') })
        .bindPopup(buildTextPopup('Selected complaint coordinates'))
        .addTo(group);
      map.setView(pos, Math.max(map.getZoom(), 14));
    }

    circles.forEach((c) => {
      if (!isValidCoordinate(c.lat) || !isValidCoordinate(c.lng)) return;
      L.circle([Number(c.lat), Number(c.lng)], {
        radius: c.radiusMeters || 350,
        color: '#e11d48',
        fillColor: '#fb7185',
        fillOpacity: 0.16,
        weight: 2,
      })
        .bindPopup(buildTextPopup(c.label || 'Recurring complaint hotspot'))
        .addTo(group);
    });

    markers.forEach((m) => {
      if (!isValidCoordinate(m.lat) || !isValidCoordinate(m.lng)) return;
      const color = STATUS_PIN_COLORS[m.status] || '#0f2942';
      const marker = L.marker([Number(m.lat), Number(m.lng)], {
        icon: createPinIcon(color, m.label ?? ''),
      });
      const popupEl = buildMarkerPopup(m);
      if (popupEl) {
        marker.bindPopup(popupEl);
      }
      marker.addTo(group);
    });

    if (!pickerPosition && markers.length > 0) {
      const validPoints = markers
        .filter((m) => isValidCoordinate(m.lat) && isValidCoordinate(m.lng))
        .map((m) => [Number(m.lat), Number(m.lng)]);
      if (validPoints.length > 1) {
        map.fitBounds(validPoints, { padding: [32, 32], maxZoom: 14 });
      } else if (validPoints.length === 1) {
        map.setView(validPoints[0], 14);
      }
    }
  }, [markers, circles, pickerPosition]);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 ${heightClass}`}
      aria-label="CivicLoop OpenStreetMap complaint map"
    />
  );
}
