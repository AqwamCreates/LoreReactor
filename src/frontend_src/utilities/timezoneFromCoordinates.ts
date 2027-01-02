// src/frontend_src/utilities/timezoneFromCoordinates.ts
// Timezone of the nearest known city. City data from GeoNames (https://www.geonames.org), CC BY 4.0.
import cityTimezones from '../dictionaries/cityTimezones.json';

// Farther than this from any city, such as mid-ocean, use the nautical zone for the longitude.
const MAX_CITY_DISTANCE_DEG = 8;

export function timezoneFromCoordinates(latitude: number, longitude: number): string {
    const { points, zones } = cityTimezones;
    const longitudeScale = Math.cos((latitude * Math.PI) / 180);
    let bestDistance = Infinity;
    let bestZone = 0;

    for (let i = 0; i < points.length; i += 3) {
        const latitudeDelta = points[i] / 100 - latitude;
        const longitudeDelta = ((((points[i + 1] / 100 - longitude) % 360) + 540) % 360 - 180) * longitudeScale;
        const distance = latitudeDelta * latitudeDelta + longitudeDelta * longitudeDelta;
        if (distance < bestDistance) {
            bestDistance = distance;
            bestZone = points[i + 2];
        }
    }

    if (bestDistance <= MAX_CITY_DISTANCE_DEG * MAX_CITY_DISTANCE_DEG) return zones[bestZone];

    // The sign of the Etc zones is inverted: Etc/GMT-8 is eight hours ahead of UTC.
    const offset = Math.round(longitude / 15);
    return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
