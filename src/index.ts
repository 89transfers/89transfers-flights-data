import { CONFIG } from './config';
import { getFlights, refreshAllFlightData } from './service';
import { ApiResponse, ErrorResponse, Env } from './types';
import { createJsonResponse, formatDate, getCorsOrigin, isAuthorizedBearer, parseLocalDate } from './utils';

/**
 * Main worker entry point
 * Handles requests to /flights endpoint with query parameters
 * Uses KV storage for caching responses
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      // Handle CORS preflight requests
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          headers: {
            'Access-Control-Allow-Origin': getCorsOrigin(request),
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Vary': 'Origin',
          },
        });
      }

      // Authenticated manual refresh endpoint (POST only, fail-closed Bearer token)
      if (path === CONFIG.ENDPOINTS.REFRESH) {
        if (request.method !== 'POST') {
          return createJsonResponse(
            { error: 'Method not allowed' } as ErrorResponse,
            405,
            request,
            { 'Allow': 'POST', 'Cache-Control': 'no-store' }
          );
        }

        if (!env.REFRESH_TOKEN) {
          return createJsonResponse(
            { error: 'Refresh endpoint is not configured' } as ErrorResponse,
            503,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        if (!(await isAuthorizedBearer(request, env.REFRESH_TOKEN))) {
          return createJsonResponse(
            { error: 'Unauthorized' } as ErrorResponse,
            401,
            request,
            { 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' }
          );
        }

        await refreshAllFlightData(env);
        return createJsonResponse(
          { message: 'Flight data refreshed successfully' },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Public read endpoints accept GET only
      if (request.method !== 'GET') {
        return createJsonResponse(
          { error: 'Method not allowed' } as ErrorResponse,
          405,
          request,
          { 'Allow': 'GET, OPTIONS' }
        );
      }

      if (path === CONFIG.ENDPOINTS.FLIGHTS) {
        const origin = url.searchParams.get('origin')?.toUpperCase();
        const destination = url.searchParams.get('destination')?.toUpperCase();
        const date = url.searchParams.get('date');

        console.log(`Received request - Origin: ${origin}, Destination: ${destination}, Date: ${date}`);

        if (!origin || !destination || !date) {
          return createJsonResponse(
            { error: 'Missing required parameters: origin, destination, date' } as ErrorResponse,
            400,
            request
          );
        }

        const requestDate = parseLocalDate(date);
        if (!requestDate) {
          return createJsonResponse(
            { error: 'Invalid date format. Use YYYY-MM-DD' } as ErrorResponse,
            400,
            request
          );
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const maxDate = new Date(today);
        maxDate.setDate(maxDate.getDate() + CONFIG.MAX_DAYS_AHEAD);

        if (requestDate < today || requestDate > maxDate) {
          return createJsonResponse(
            {
              error: `Date must be between ${formatDate(today)} and ${formatDate(maxDate)}`
            } as ErrorResponse,
            400,
            request
          );
        }

        const formattedDate = formatDate(requestDate);
        console.log(`Formatted date: ${formattedDate}`);

        const flights = await getFlights(origin, destination, formattedDate, env);

        return createJsonResponse({
          totalFlights: flights.length,
          flights
        } as ApiResponse, 200, request);
      }

      return createJsonResponse(
        { error: 'Not Found' } as ErrorResponse,
        404,
        request
      );
    } catch (error) {
      console.error('Error:', error);
      return createJsonResponse(
        { error: 'Internal server error' } as ErrorResponse,
        500,
        request
      );
    }
  },

  // Cron trigger for refreshing flight data
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(refreshAllFlightData(env));
  }
};
