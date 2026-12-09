export interface MeterReminderInput {
  expiresAt: string;
  floor?: string | null;
  zone?: string | null;
  spotNumber?: string | null;
  notes?: string;
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Generates an RFC 5545 calendar event with a 10-minute-before alert
 * so both iOS and Android calendars notify reliably on the lock screen.
 */
export function buildMeterReminderIcs(input: MeterReminderInput): string {
  const end = new Date(input.expiresAt);
  if (Number.isNaN(end.getTime())) {
    throw new Error('Invalid meter expiration timestamp.');
  }

  const start = new Date(end.getTime() - 10 * 60 * 1000);
  const locationParts = [
    input.floor ? `Floor ${input.floor}` : null,
    input.zone ? `Zone ${input.zone}` : null,
    input.spotNumber ? `Spot ${input.spotNumber}` : null,
  ].filter(Boolean);

  const descriptionParts = [
    locationParts.length > 0 ? `Location: ${locationParts.join(' • ')}` : null,
    input.notes?.trim() ? `Notes: ${input.notes.trim()}` : null,
    'Reminder created by TapPark',
  ].filter(Boolean);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TapPark//Parking Meter Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:tappark-meter-${end.getTime()}@tappark.app`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    'SUMMARY:Move Car - Parking Meter Expires Soon',
    `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
    ...(locationParts.length > 0
      ? [`LOCATION:${escapeIcsText(locationParts.join(', '))}`]
      : []),
    'BEGIN:VALARM',
    'TRIGGER:-PT0M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Parking meter expires in 10 minutes',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}
