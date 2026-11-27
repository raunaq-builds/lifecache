import { Signal, SignalType, Source } from '../types';

interface SeedSpec {
  type: SignalType;
  /** ISO-ish local time: '2026-11-20T09:12:00' */
  at: string;
  end?: string;
  title: string;
  detail?: string;
  place?: string;
  lat?: number;
  lon?: number;
  people?: string[];
  source?: Source;
  confidence?: number;
}

// Demo journey: Delhi to Dehradun road trip, Fri 20 Nov to Sun 22 Nov 2026,
// including the car breakdown scenario used to stress-test the concept.
const SPECS: SeedSpec[] = [
  // Day 1 - departure, breakdown, garage
  { type: 'calendar', at: '2026-11-20T07:00:00', end: '2026-11-20T09:00:00', title: 'Pack + load the car', place: 'Home, Pitampura, Delhi', lat: 28.6969, lon: 77.1380, detail: 'Calendar block created two days earlier.' },
  { type: 'location', at: '2026-11-20T07:48:00', title: 'Left home', place: 'Pitampura, Delhi', lat: 28.6969, lon: 77.1380, detail: 'First movement of the day.' },
  { type: 'app', at: '2026-11-20T08:05:00', title: 'Google Maps navigation started', detail: 'Route: Delhi to Dehradun via Saharanpur.' },
  { type: 'photo', at: '2026-11-20T08:40:00', title: 'Photo: sunrise on NH-344', place: 'Near Baraut, UP', lat: 29.1000, lon: 77.2620, detail: 'Photo taken from the passenger seat.' },
  { type: 'voice', at: '2026-11-20T10:25:00', title: 'Voice note: engine noise worry', place: 'Near Muzaffarnagar', lat: 29.4727, lon: 77.7085, detail: 'Recorded 41 seconds: "kuch awaaz aa rahi hai engine se".' },
  { type: 'location', at: '2026-11-20T10:50:00', title: 'Car pulled over', place: 'NH-58 near Muzaffarnagar', lat: 29.4680, lon: 77.7050, detail: 'Stopped moving for 70+ minutes.' },
  { type: 'photo', at: '2026-11-20T10:58:00', title: 'Photo: open bonnet', place: 'NH-58 near Muzaffarnagar', lat: 29.4680, lon: 77.7050, detail: 'Coolant leak visible.' },
  { type: 'message', at: '2026-11-20T11:15:00', title: 'Text to roadside assistance', detail: 'Shared live location and bonnet photo.', place: 'NH-58 near Muzaffarnagar', lat: 29.4680, lon: 77.7050 },
  { type: 'calendar', at: '2026-11-20T12:30:00', end: '2026-11-20T15:00:00', title: 'Sharma Motors garage visit', place: 'Muzaffarnagar', lat: 29.4727, lon: 77.7085, detail: 'Added to calendar while waiting. Radiator hose replaced.' },
  { type: 'document', at: '2026-11-20T15:05:00', title: 'Garage invoice PDF saved', place: 'Muzaffarnagar', detail: 'Rs 2,850. Paid UPI.' },
  { type: 'location', at: '2026-11-20T16:20:00', title: 'Back on the highway', place: 'Roorkee bypass', lat: 29.8543, lon: 77.8880 },
  { type: 'photo', at: '2026-11-20T18:10:00', title: 'Photo: check-in selfie', place: 'Hotel Aketa, Dehradun', lat: 30.3165, lon: 78.0322, people: ['Self'] },
  { type: 'calendar', at: '2026-11-20T18:30:00', end: '2026-11-22T11:00:00', title: 'Hotel Aketa stay', place: 'Dehradun', lat: 30.3165, lon: 78.0322, detail: 'Booking for 2 nights.' },
  { type: 'message', at: '2026-11-20T19:05:00', title: '"Pahunch gaye, car theek hai" to family group', place: 'Dehradun', lat: 30.3165, lon: 78.0322 },
  { type: 'app', at: '2026-11-20T21:40:00', title: 'Zomato order delivered', place: 'Hotel Aketa, Dehradun', lat: 30.3165, lon: 78.0322, detail: 'Dinner in. Day total screen time 5h 12m.' },

  // Day 2 - Mussoorie
  { type: 'photo', at: '2026-11-21T08:15:00', title: 'Photo: breakfast view', place: 'Hotel Aketa, Dehradun', lat: 30.3165, lon: 78.0322 },
  { type: 'location', at: '2026-11-21T09:30:00', title: 'Drive to Mussoorie starts', place: 'Dehradun', lat: 30.3165, lon: 78.0322 },
  { type: 'photo', at: '2026-11-21T10:45:00', title: 'Photo: Kempty Falls', place: 'Kempty Falls', lat: 30.4867, lon: 78.0376, detail: '17 photos in 20 minutes.' },
  { type: 'voice', at: '2026-11-21T12:10:00', title: 'Voice note: itinerary thoughts', place: 'Mussoorie Mall Road', lat: 30.4598, lon: 78.0644, detail: '2m 03s: skip Company Garden, do Camel\u2019s Back at sunset.' },
  { type: 'location', at: '2026-11-21T13:00:00', title: 'Lunch stop', place: 'Kalsang, Mall Road', lat: 30.4591, lon: 78.0651 },
  { type: 'photo', at: '2026-11-21T17:35:00', title: 'Photo: sunset at Camel\u2019s Back Road', place: 'Mussoorie', lat: 30.4620, lon: 78.0550, detail: 'Best light of the trip.' },
  { type: 'screenshot', at: '2026-11-21T19:20:00', title: 'Screenshot: cafe recommendation', detail: 'Saved "Cafe By The Way" from a reel.' },
  // Deliberate contradiction: a fix in Delhi 9 minutes after Mussoorie.
  { type: 'location', at: '2026-11-21T17:44:00', title: 'Location ping: Pitampura, Delhi', place: 'Delhi', lat: 28.6969, lon: 77.1380, detail: 'Recorded by a tablet left at home on the same account.', confidence: 0.6 },
  { type: 'app', at: '2026-11-21T22:05:00', title: 'Photos app: edited 9 pictures', place: 'Hotel Aketa, Dehradun', lat: 30.3165, lon: 78.0322 },

  // Day 3 - return
  { type: 'location', at: '2026-11-22T10:40:00', title: 'Checked out', place: 'Hotel Aketa, Dehradun', lat: 30.3165, lon: 78.0322 },
  { type: 'document', at: '2026-11-22T10:45:00', title: 'Hotel bill PDF saved', place: 'Dehradun', detail: 'Rs 7,200 for 2 nights.' },
  { type: 'photo', at: '2026-11-22T12:30:00', title: 'Photo: lunch dhaba', place: 'Saharanpur', lat: 29.9680, lon: 77.5552 },
  { type: 'voice', at: '2026-11-22T15:20:00', title: 'Voice note: trip expense split', detail: '1m 12s: fuel 3,400 + tolls 610 + stay 7,200 + food ~2,900.' },
  { type: 'location', at: '2026-11-22T17:55:00', title: 'Reached home', place: 'Pitampura, Delhi', lat: 28.6969, lon: 77.1380, detail: 'Trip odometer: 582 km.' },
];

/** Seeded sample records carry ids starting with demo-; real captures never do. */
export const isSampleSignal = (s: { id: string }): boolean => s.id.startsWith('demo-');

export function demoSignals(): Signal[] {
  const now = Date.now();
  return SPECS.map((s, i) => ({
    id: `demo-${i.toString().padStart(3, '0')}`,
    type: s.type,
    timestamp: new Date(s.at + '+05:30').getTime(),
    endTime: s.end ? new Date(s.end + '+05:30').getTime() : undefined,
    title: s.title,
    detail: s.detail,
    place: s.place,
    lat: s.lat,
    lon: s.lon,
    people: s.people,
    tz: 'Asia/Calcutta',
    source: s.source ?? 'import',
    confidence: s.confidence ?? 0.92,
    createdAt: now,
    updatedAt: now,
  }));
}

export const DEMO_NOTE =
  'Sample journey: a 3-day Delhi-Dehradun road trip with a car breakdown. Replace it with your own records anytime from the Data tab.';
