// Checks a reply against Orbit's event contract v1 before it is sent, so a mistake shows up in n8n with a clear
// message instead of the caller hearing the fallback line. Orbit checks again on its side, including the
// agent-specific rules this node cannot know (declared variable names and types, allowed list values).

/** A problem with the reply: where it is (a JSON pointer) and what is wrong. */
export type ReplyProblem = [string, string];

export const MAX_VARIABLES = 10;
export const MAX_TEXT_LENGTH = 80;
export const MAX_SPEAK_HINT_LENGTH = 300;
export const MAX_SMS_LENGTH = 320;
export const MAX_INCOMING_REPLY_BYTES = 4096;
export const MAX_TOOL_REPLY_BYTES = 16384;

/** Characters as JSON Schema counts them (code points), so an emoji counts once. */
function characters(text: string): number {
	return [...text].length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The same link rule as the contract's check script: https links are set aside first, then what is left
// must hold no other link (another scheme, a scheme phones open without //, or a link with no scheme).
const HTTPS_LINK = /(^|[^A-Za-z0-9+.:/-])https:\/\/[^\s<>"'`,;()[\]{}|\\^]+/giu;
const OTHER_LINKS = [
	/(^|[^A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\//u,
	/(^|[^A-Za-z0-9+.-])(https?|mailto|tel|sms|smsto|mms|callto|sip|sips|facetime|facetime-audio|geo|maps|data|javascript|vbscript|file|intent|market):(?=\S)/iu,
	/(^|[^A-Za-z0-9.@/-])www\.[A-Za-z0-9-]/iu,
	/(^|[^A-Za-z0-9.@/-])([A-Za-z0-9-]+\.)+[A-Za-z]{2,}\/\S/u,
];

export function smsHasNonHttpsLink(sms: string): boolean {
	const rest = sms.replace(HTTPS_LINK, '$1 ');
	return OTHER_LINKS.some((pattern) => pattern.test(rest));
}

/** The size Orbit measures: the UTF-8 bytes of the JSON body as sent. */
export function replyBytes(reply: unknown): number {
	return Buffer.byteLength(JSON.stringify(reply), 'utf8');
}

/** A reply to "call arrives" (call.incoming): `{ variables: { name: text | number | true/false } }`. */
export function incomingReplyProblems(reply: unknown): ReplyProblem[] {
	if (!isPlainObject(reply)) return [['', 'the reply must be a JSON object']];
	const problems: ReplyProblem[] = [];
	for (const key of Object.keys(reply)) {
		if (key !== 'variables') problems.push([`/${key}`, 'only "variables" may be sent']);
	}
	const variables = reply.variables;
	if (!isPlainObject(variables)) {
		problems.push(['/variables', 'variables must be an object of names and values']);
		return problems;
	}
	const names = Object.keys(variables);
	if (names.length > MAX_VARIABLES) problems.push(['/variables', `at most ${MAX_VARIABLES} variables`]);
	for (const name of names) {
		const value = variables[name];
		const where = `/variables/${name}`;
		if (name.length === 0) problems.push([where, 'a variable name cannot be empty']);
		if (typeof value === 'string') {
			if (characters(value) > MAX_TEXT_LENGTH) problems.push([where, `text is at most ${MAX_TEXT_LENGTH} characters`]);
		} else if (typeof value === 'number') {
			if (!Number.isFinite(value)) problems.push([where, 'a number must be finite']);
		} else if (typeof value !== 'boolean') {
			problems.push([where, 'a value is text, a number or true/false']);
		}
	}
	if (problems.length === 0 && replyBytes(reply) > MAX_INCOMING_REPLY_BYTES) {
		problems.push(['', `the whole reply is at most ${MAX_INCOMING_REPLY_BYTES} bytes`]);
	}
	return problems;
}

/** A reply to "a tool during the call" (tool.invoked): `{ result, speak_hint?, sms? }`. */
export function toolReplyProblems(reply: unknown): ReplyProblem[] {
	if (!isPlainObject(reply)) return [['', 'the reply must be a JSON object']];
	const problems: ReplyProblem[] = [];
	for (const key of Object.keys(reply)) {
		if (!['result', 'speak_hint', 'sms'].includes(key)) {
			problems.push([`/${key}`, 'only "result", "speak_hint" and "sms" may be sent']);
		}
	}
	if (!Object.prototype.hasOwnProperty.call(reply, 'result') || reply.result === undefined) {
		problems.push(['/result', 'result is required']);
	}
	if (reply.speak_hint !== undefined) {
		if (typeof reply.speak_hint !== 'string') problems.push(['/speak_hint', 'speak_hint must be text']);
		else if (characters(reply.speak_hint) > MAX_SPEAK_HINT_LENGTH) {
			problems.push(['/speak_hint', `speak_hint is at most ${MAX_SPEAK_HINT_LENGTH} characters`]);
		}
	}
	if (reply.sms !== undefined) {
		if (typeof reply.sms !== 'string') problems.push(['/sms', 'sms must be text']);
		else {
			if (characters(reply.sms) > MAX_SMS_LENGTH) problems.push(['/sms', `sms is at most ${MAX_SMS_LENGTH} characters`]);
			if (smsHasNonHttpsLink(reply.sms)) problems.push(['/sms', 'every link in the text must start with https://']);
		}
	}
	if (problems.length === 0 && replyBytes(reply) > MAX_TOOL_REPLY_BYTES) {
		problems.push(['', `the whole reply is at most ${MAX_TOOL_REPLY_BYTES} bytes`]);
	}
	return problems;
}
