/**
 * Formats a date as YYYY-MM-DD
 */
export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses YYYY-MM-DD as a local calendar date and rejects silent rollovers.
 */
export function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

/**
 * Returns the next day's date in YYYY-MM-DD format
 */
export function getNextDayDate(currentDate: string): string {
  const date = new Date(currentDate);
  date.setDate(date.getDate() + 1);
  return formatDate(date);
}

/**
 * Returns the previous day's date in YYYY-MM-DD format
 */
export function getPreviousDayDate(currentDate: string): string {
  const date = new Date(currentDate);
  date.setDate(date.getDate() - 1);
  return formatDate(date);
}

/**
 * Generates dates for the next N days starting from today
 */
export function* generateDates(days: number): Generator<Date> {
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const date = new Date(now);
    date.setDate(date.getDate() + i);
    yield date;
  }
}

/**
 * Checks if a flight is an overnight flight (arrival time is earlier than departure time)
 */
export function isOvernightFlight(departureTime: string, arrivalTime: string): boolean {
  return arrivalTime < departureTime;
}

/**
 * Calculates flight duration in minutes
 */
export function calculateDuration(departureTime: string, arrivalTime: string, isOvernight: boolean): number {
  const [depHours, depMinutes] = departureTime.split(':').map(Number);
  const [arrHours, arrMinutes] = arrivalTime.split(':').map(Number);
  
  let durationMinutes = (arrHours * 60 + arrMinutes) - (depHours * 60 + depMinutes);
  
  // If it's an overnight flight, add 24 hours (1440 minutes)
  if (isOvernight || durationMinutes < 0) {
    durationMinutes += 1440;
  }
  
  return durationMinutes;
}

/**
 * Creates a URL for fetching flight data
 */
export function createFlightDataUrl(baseUrl: string, type: string, airport: string, date: Date, hour: number): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  
  return `${baseUrl}/${type}/${airport}/?year=${year}&month=${month}&date=${day}&hour=${hour}`;
}

/**
 * Extracts JSON data from HTML response
 * @throws {Error} If markers are not found in the HTML
 */
export function extractJsonFromHtml(html: string, startMarker: string, endMarker: string): any {
  const startIndex = html.indexOf(startMarker);
  const endIndex = html.indexOf(endMarker);
  
  if (startIndex === -1 || endIndex === -1) {
    throw new Error('Could not find flight data in the page');
  }

  const jsonText = html.slice(startIndex + startMarker.length, endIndex);
  return JSON.parse(jsonText);
}

const ALLOWED_ORIGINS = [
  'https://89transfers.com',
  'https://www.89transfers.com',
  'https://preview.89transfers.com',
];

const PAGES_PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.v3-team-2025\.pages\.dev$/;

export function getCorsOrigin(request?: Request): string {
  const origin = request?.headers.get('Origin') || '';
  if (ALLOWED_ORIGINS.includes(origin) || PAGES_PREVIEW_ORIGIN_RE.test(origin)) {
    return origin;
  }
  return ALLOWED_ORIGINS[0];
}

/**
 * Constant-time string comparison using SHA-256 fixed-length digests.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBuffer | ArrayBufferView, y: ArrayBuffer | ArrayBufferView) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(bytesA, bytesB);
  }
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function isAuthorizedBearer(request: Request, expectedToken: string | undefined): Promise<boolean> {
  if (!expectedToken) return false;
  const auth = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  const provided = match?.[1]?.trim() || '';
  if (!provided) return false;
  return constantTimeEqual(provided, expectedToken);
}

/**
 * Creates a JSON response with appropriate headers
 */
export function createJsonResponse(
  data: any,
  status: number = 200,
  request?: Request,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'content-type': 'application/json;charset=UTF-8',
      'access-control-allow-origin': getCorsOrigin(request),
      'vary': 'Origin',
      ...extraHeaders,
    },
  });
}
