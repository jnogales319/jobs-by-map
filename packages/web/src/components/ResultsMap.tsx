import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';
import type { Company } from '@jobs-by-map/shared';

interface ResultsMapProps {
  companies: Company[];
  center: { latitude: number; longitude: number };
  highlightedCompany: string | null;
}

/**
 * A visual enhancement over ResultsList, not a separate source of truth
 * (docs/SPEC.md §8) — every pin corresponds to an office already described in
 * the list. A company with multiple qualifying offices gets one pin per
 * office, all tied to its single list row (docs/SPEC.md §3.2).
 */
export function ResultsMap({ companies, center, highlightedCompany }: ResultsMapProps) {
  return (
    <MapContainer
      center={[center.latitude, center.longitude]}
      zoom={10}
      style={{ height: '100%', width: '100%' }}
      aria-label="Map of matching company offices"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {companies.flatMap((company) =>
        company.offices.map((office) => (
          <Marker
            key={`${company.name}-${office.locationLabel}`}
            position={[office.coordinates.latitude, office.coordinates.longitude]}
            opacity={highlightedCompany === null || highlightedCompany === company.name ? 1 : 0.4}
          >
            <Popup>
              {company.name} — {office.locationLabel} (~{office.distanceMiles.toFixed(1)} mi)
            </Popup>
          </Marker>
        )),
      )}
    </MapContainer>
  );
}
