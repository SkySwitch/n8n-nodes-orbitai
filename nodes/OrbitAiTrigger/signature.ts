import { createHmac, timingSafeEqual } from 'crypto';

/** Requests signed more than this long ago are refused, so a captured request cannot be replayed later. */
export const MAX_AGE_SECONDS = 300;

const SIGNATURE_ENTRY = /^v1=([0-9a-f]{64})$/;

/** Why a request was accepted or refused, as Orbit's event contract v1 names it. */
export type SignatureVerdict = 'accept' | 'missing_header' | 'malformed' | 'stale' | 'signature';

function headerValue(headers: Record<string, unknown>, name: string): string | undefined {
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== name) continue;
		if (Array.isArray(value)) return value.length === 1 ? String(value[0]) : undefined;
		return value === undefined || value === null ? undefined : String(value);
	}
	return undefined;
}

export function sign(secret: string, timestamp: string, rawBody: Buffer | string): string {
	return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

/**
 * Checks an Orbit request as Orbit's event contract v1 defines it: HMAC-SHA256 over
 * `X-AIR-Timestamp + "." + raw body`, hex, sent as `X-AIR-Signature: v1=<hex>`. During a secret
 * rotation the header carries two values, `v1=<new>,v1=<old>`, and any match is enough.
 * The raw body must be the exact bytes received, not JSON parsed and written out again.
 */
export function verifyOrbitSignature(
	headers: Record<string, unknown>,
	rawBody: Buffer | string | undefined,
	secrets: string[],
	nowSeconds: number = Math.floor(Date.now() / 1000),
): SignatureVerdict {
	const timestamp = headerValue(headers, 'x-air-timestamp');
	const header = headerValue(headers, 'x-air-signature');
	if (!timestamp || !header) return 'missing_header';
	const given = header
		.split(',')
		.map((part) => SIGNATURE_ENTRY.exec(part.trim()))
		.filter((match): match is RegExpExecArray => match !== null)
		.map((match) => match[1]);
	if (!/^[0-9]+$/.test(timestamp) || given.length === 0) return 'malformed';
	if (nowSeconds - Number(timestamp) > MAX_AGE_SECONDS) return 'stale';
	if (rawBody === undefined) return 'signature';
	for (const secret of secrets) {
		if (!secret) continue;
		const expected = Buffer.from(sign(secret, timestamp, rawBody));
		if (given.some((value) => timingSafeEqual(expected, Buffer.from(value)))) return 'accept';
	}
	return 'signature';
}
