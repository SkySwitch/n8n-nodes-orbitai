import type {
	IDataObject,
	JsonObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { orbitApiUrl } from '../../credentials/OrbitAiApi.credentials';
import { SAMPLE_EVENTS } from './samples';
import { verifyOrbitSignature } from './signature';

/** Orbit's registration for one webhook URL: its id, its tenant and the signing secret Orbit returned once. */
interface Registration {
	id: string;
	tenantId: string;
	secret: string;
}

type OrbitEvent = 'call.incoming' | 'tool.invoked' | 'call.ended';

/** Orbit's name for each event on its n8n Workflows. */
const ORBIT_EVENTS: Record<OrbitEvent, string> = {
	'call.incoming': 'PRE_CALL',
	'tool.invoked': 'IN_CALL',
	'call.ended': 'POST_CALL',
};

function webhooksPath(tenantId: string, id = ''): string {
	return `/tenants/${tenantId}/integration-webhooks/${id}`;
}

/** Orbit refuses a Workflow name longer than this. */
const MAX_NAME_LENGTH = 80;

async function orbitRequest(
	ctx: IHookFunctions | ILoadOptionsFunctions,
	method: 'GET' | 'POST' | 'DELETE',
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<IDataObject> {
	const credentials = await ctx.getCredentials('orbitAiApi');
	const baseUrl = orbitApiUrl(credentials.environment);
	return (await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'orbitAiApi', {
		method,
		url: `${baseUrl}/api/v1${path}`,
		body,
		qs,
		json: true,
	})) as IDataObject;
}

function hasStatus(error: unknown, status: number): boolean {
	const e = error as { httpCode?: string | number; response?: { status?: number }; cause?: { response?: { status?: number } } };
	return String(e?.httpCode) === String(status) || e?.response?.status === status || e?.cause?.response?.status === status;
}

/** True when Orbit answered 404: the registration is already gone. */
function isNotFound(error: unknown): boolean {
	return hasStatus(error, 404);
}

/** True when Orbit answered 409 to a delete: an active agent still uses the Workflow, so it can only be paused. */
function isInUse(error: unknown): boolean {
	return hasStatus(error, 409);
}

function registrations(ctx: IHookFunctions | IWebhookFunctions): Record<string, Registration> {
	const data = ctx.getWorkflowStaticData('node');
	if (!data.registrations || typeof data.registrations !== 'object') data.registrations = {};
	return data.registrations as Record<string, Registration>;
}

/** The agent option value carries its tenant, since Orbit's integration webhooks are tenant-scoped. */
function parseAgent(value: string): { tenantId: string; agentId: string } {
	const [tenantId, agentId] = String(value || '').split(':');
	return { tenantId: tenantId ?? '', agentId: agentId ?? '' };
}

function dispositionFilter(value: unknown): string[] {
	return String(value ?? '')
		.split(',')
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
}

export class OrbitAiTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Orbit AI Trigger',
		name: 'orbitAiTrigger',
		icon: { light: 'file:orbitai.light.svg', dark: 'file:orbitai.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{ {"call.incoming": "Pre-call: when a call arrives", "tool.invoked": "Mid-call: when a tool is used", "call.ended": "Post-call: when a call ends"}[$parameter["event"]] }}',
		description: 'Starts the workflow from an Orbit AI voice agent: when a call arrives, during the call, or when it ends',
		defaults: { name: 'Orbit AI Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'orbitAiApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: '={{$parameter["event"] === "call.ended" ? "onReceived" : "responseNode"}}',
				path: 'orbitai',
			},
		],
		properties: [
			{
				displayName: 'Agent Name or ID',
				name: 'agent',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getAgents' },
				default: '',
				required: true,
				description:
					'The Orbit AI agent this workflow is for. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				options: [
					{
						name: 'Pre-Call: When a Call Arrives',
						value: 'call.incoming',
						description:
							'Runs before the greeting, with the caller\'s number. End the workflow with "Respond to Orbit AI" to send back variables.',
					},
					{
						name: 'Mid-Call: When a Tool Is Used During the Call',
						value: 'tool.invoked',
						description:
							'Runs when the agent uses the named tool. End the workflow with "Respond to Orbit AI" to send back the result.',
					},
					{
						name: 'Post-Call: When a Call Ends',
						value: 'call.ended',
						description: "Runs after the call, with the call details, a summary and the disposition",
					},
				],
				default: 'call.ended',
			},
			{
				displayName: 'Tool Name',
				name: 'tool',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. book_appointment',
				description: 'The name of the tool as it is set up on the agent in Orbit AI',
				displayOptions: { show: { event: ['tool.invoked'] } },
			},
			{
				displayName: 'Additional Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { event: ['call.ended'] } },
				options: [
					{
						displayName: 'Only These Dispositions',
						name: 'dispositions',
						type: 'string',
						default: '',
						placeholder: 'e.g. booked, follow_up',
						description:
							'Comma-separated. Leave empty to run after every call. The default values are escalation, booked, follow_up, wrong_number and no_action.',
					},
				],
			},
			{
				displayName:
					'In test mode ("Listen for test event") this node does not register with Orbit AI. Send any request to the test URL and it outputs a sample event. Real events start when the workflow is published.',
				name: 'testModeNotice',
				type: 'notice',
				default: '',
			},
		],
	};

	methods = {
		loadOptions: {
			async getAgents(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const response = await orbitRequest(this, 'GET', '/tenants/agents/', undefined, { limit: 500 });
				const agents = (response.data as IDataObject[] | undefined) ?? [];
				return agents.map((agent) => ({
					name: agent.tenantName ? `${String(agent.name)} (${String(agent.tenantName)})` : String(agent.name),
					value: `${String(agent.tenantId)}:${String(agent.id)}`,
				}));
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				// Test mode never registers with Orbit, so there is nothing to look for.
				if (this.getMode() === 'manual') return false;
				const url = this.getNodeWebhookUrl('default') as string;
				const registration = registrations(this)[url];
				if (!registration) return false;
				let workflow: IDataObject;
				try {
					workflow = await orbitRequest(this, 'GET', webhooksPath(registration.tenantId, registration.id));
				} catch (error) {
					if (!isNotFound(error)) throw new NodeApiError(this.getNode(), error as JsonObject);
					delete registrations(this)[url];
					return false;
				}
				if (workflow.status === 'active') return true;
				if (workflow.status === 'paused') {
					try {
						await orbitRequest(this, 'POST', `${webhooksPath(registration.tenantId, registration.id)}/resume`);
					} catch (error) {
						throw new NodeApiError(this.getNode(), error as JsonObject);
					}
					return true;
				}
				throw new NodeOperationError(
					this.getNode(),
					'Orbit AI has blocked this workflow. Ask your Orbit AI team to check it in Orbit AI, then publish again.',
				);
			},
			async create(this: IHookFunctions): Promise<boolean> {
				if (this.getMode() === 'manual') return true;
				const url = this.getNodeWebhookUrl('default') as string;
				const { tenantId, agentId } = parseAgent(this.getNodeParameter('agent') as string);
				if (!tenantId || !agentId) {
					throw new NodeOperationError(this.getNode(), 'Choose the Orbit AI agent this workflow is for');
				}
				const event = this.getNodeParameter('event') as OrbitEvent;
				const metadata: IDataObject = {
					source: 'n8n-node',
					agentId,
					event,
					workflowId: String(this.getWorkflow().id ?? ''),
				};
				if (event === 'tool.invoked') {
					const tool = String(this.getNodeParameter('tool', '')).trim();
					if (!tool) throw new NodeOperationError(this.getNode(), 'Enter the name of the tool this workflow runs for');
					metadata.tool = tool;
				}
				const body: IDataObject = {
					name: (this.getWorkflow().name || 'Untitled workflow').trim().slice(0, MAX_NAME_LENGTH),
					event: ORBIT_EVENTS[event],
					url,
					allAgents: false,
					agents: [{ id: agentId }],
					metadata,
				};
				const response = await orbitRequest(this, 'POST', webhooksPath(tenantId), body);
				if (!response.id || !response.signingSecret) {
					throw new NodeOperationError(this.getNode(), 'Orbit AI did not return a registration id and signing secret');
				}
				registrations(this)[url] = { id: String(response.id), tenantId, secret: String(response.signingSecret) };
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				if (this.getMode() === 'manual') return true;
				const url = this.getNodeWebhookUrl('default') as string;
				const registration = registrations(this)[url];
				if (!registration) return true;
				try {
					await orbitRequest(this, 'DELETE', webhooksPath(registration.tenantId, registration.id));
				} catch (error) {
					if (isInUse(error)) {
						try {
							await orbitRequest(this, 'POST', `${webhooksPath(registration.tenantId, registration.id)}/pause`);
						} catch (pauseError) {
							throw new NodeApiError(this.getNode(), pauseError as JsonObject);
						}
						return true;
					}
					if (!isNotFound(error)) throw new NodeApiError(this.getNode(), error as JsonObject);
				}
				delete registrations(this)[url];
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const event = this.getNodeParameter('event') as OrbitEvent;
		const res = this.getResponseObject();

		// Test mode: nothing is registered with Orbit and no request is trusted. Whatever arrives, the
		// output is the fixed sample event, so data from an unknown sender never enters the workflow.
		if (this.getMode() === 'manual') {
			return { workflowData: [this.helpers.returnJsonArray([SAMPLE_EVENTS[event]])] };
		}

		const registration = registrations(this)[this.getNodeWebhookUrl('default') as string];
		const rawBody = (this.getRequestObject() as { rawBody?: Buffer }).rawBody;
		const verdict = registration
			? verifyOrbitSignature(this.getHeaderData() as Record<string, unknown>, rawBody, [registration.secret])
			: 'signature';
		if (verdict !== 'accept' || rawBody === undefined) {
			res.status(401).json({ rejected: verdict === 'accept' ? 'signature' : verdict });
			return { noWebhookResponse: true };
		}

		let body: IDataObject;
		try {
			body = JSON.parse(rawBody.toString('utf8')) as IDataObject;
		} catch {
			res.status(400).json({ rejected: 'not_json' });
			return { noWebhookResponse: true };
		}

		const { agentId } = parseAgent(this.getNodeParameter('agent') as string);
		const wrongEvent = body.event !== event;
		const wrongAgent = agentId !== '' && body.agent_id !== agentId;
		const wrongTool = event === 'tool.invoked' && body.tool !== String(this.getNodeParameter('tool', '')).trim();
		if (wrongEvent || wrongAgent || wrongTool) {
			res.status(400).json({ rejected: 'not_for_this_workflow' });
			return { noWebhookResponse: true };
		}

		if (event === 'call.ended') {
			const options = this.getNodeParameter('options', {}) as IDataObject;
			const only = dispositionFilter(options.dispositions);
			if (only.length > 0 && !only.includes(String(body.disposition))) {
				res.status(200).json({ received: true, started: false });
				return { noWebhookResponse: true };
			}
		}

		return { workflowData: [this.helpers.returnJsonArray([body])] };
	}
}
