import { useEffect, useRef } from 'react';
import L from 'leaflet';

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

function createPinIcon(color = '#0f2942', label = '') {
  return L.divIcon({
    className: 'civicloop-pin',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;background:${color};border:3px solid #ffffff;box-shadow:0 2px 8px rgba(15,41,66,0.35);color:#fff;font-size:10px;font-weight:700;">${label}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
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

    if (pickerPosition && Number.isFinite(Number(pickerPosition.lat)) && Number.isFinite(Number(pickerPosition.lng))) {
      const pos = [Number(pickerPosition.lat), Number(pickerPosition.lng)];
      L.marker(pos, { icon: createPinIcon('#0d9488', '•') })
        .bindPopup('Selected complaint coordinates')
        .addTo(group);
      map.setView(pos, Math.max(map.getZoom(), 14));
    }

    circles.forEach((c) => {
      if (!Number.isFinite(Number(c.lat)) || !Number.isFinite(Number(c.lng))) return;
      L.circle([Number(c.lat), Number(c.lng)], {
        radius: c.radiusMeters || 350,
        color: '#e11d48',
        fillColor: '#fb7185',
        fillOpacity: 0.16,
        weight: 2,
      })
        .bindPopup(c.label || 'Recurring complaint hotspot')
        .addTo(group);
    });

    markers.forEach((m) => {
      if (!Number.isFinite(Number(m.lat)) || !Number.isFinite(Number(m.lng))) return;
      const color = STATUS_PIN_COLORS[m.status] || '#0f2942';
      const marker = L.marker([Number(m.lat), Number(m.lng)], {
        icon: createPinIcon(color),
      });
      if (m.popupHtml) {
        marker.bindPopup(m.popupHtml);
      }
      marker.addTo(group);
    });

    if (!pickerPosition && markers.length > 0) {
      const validPoints = markers
        .filter((m) => Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng)))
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
