import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

/** Orbit's API addresses. Partners choose one; there is no free URL field. */
export const ORBIT_API_URLS = {
	production: 'https://api.orbitai.cloud',
	staging: 'https://api.orbit-ai-test.com',
	local: 'http://host.docker.internal:8001',
} as const;

export function orbitApiUrl(environment: unknown): string {
	if (environment === 'staging') return ORBIT_API_URLS.staging;
	if (environment === 'local') return ORBIT_API_URLS.local;
	return ORBIT_API_URLS.production;
}

export class OrbitAiApi implements ICredentialType {
	name = 'orbitAiApi';

	displayName = 'Orbit AI API';

	icon = { light: 'file:orbitai.light.svg', dark: 'file:orbitai.dark.svg' } as const;

	documentationUrl = 'https://github.com/SkySwitch/n8n-nodes-orbitai#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Environment',
			name: 'environment',
			type: 'options',
			options: [
				{ name: 'Production', value: 'production' },
				{ name: 'Staging', value: 'staging' },
				{ name: 'Local', value: 'local' },
			],
			default: 'production',
			description: 'Use Staging only if your Orbit AI team asked you to',
		},
		{
			displayName: 'Orbit Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'Create it in Orbit AI under Settings → Orbit keys for n8n. It is only shown once.',
			required: true,
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: `={{$credentials.environment === "staging" ? "${ORBIT_API_URLS.staging}" : $credentials.environment === "local" ? "${ORBIT_API_URLS.local}" : "${ORBIT_API_URLS.production}"}}`,
			url: '/api/v1/tenants/agents/',
			qs: { limit: 1 },
		},
	};
}
