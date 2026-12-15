import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { incomingReplyProblems, toolReplyProblems } from './reply';

function parseJson(ctx: IExecuteFunctions, name: string, value: unknown): unknown {
	if (typeof value !== 'string') return value;
	try {
		return JSON.parse(value) as unknown;
	} catch {
		throw new NodeOperationError(ctx.getNode(), `${name} is not valid JSON`);
	}
}

export class RespondToOrbitAi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Respond to Orbit AI',
		name: 'respondToOrbitAi',
		icon: { light: 'file:orbitai.light.svg', dark: 'file:orbitai.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] === "variables" ? "Send variables" : "Send a tool result"}}',
		description: 'Sends the reply to Orbit AI for a workflow started by "Pre-Call" or "Mid-Call" on the Orbit AI Trigger',
		defaults: { name: 'Respond to Orbit AI' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Send Variables',
						value: 'variables',
						action: 'Send variables when a call arrives',
						description: 'Up to 10 named values for the agent. Text up to 80 characters, numbers or true/false.',
					},
					{
						name: 'Send Tool Result',
						value: 'result',
						action: 'Send the result of a tool',
						description: 'The result of the tool, with optional words for the agent and an optional text message',
					},
				],
				default: 'variables',
			},
			{
				displayName: 'Variables',
				name: 'variables',
				type: 'json',
				required: true,
				default: '{}',
				description:
					'An object of names and values, for example {"customer_name": "Sam"}. Use names declared on the agent in Orbit AI. Send {} when nothing was found.',
				displayOptions: { show: { operation: ['variables'] } },
			},
			{
				displayName: 'Result',
				name: 'result',
				type: 'json',
				required: true,
				default: '{}',
				description: 'Any JSON value: what the tool found or did',
				displayOptions: { show: { operation: ['result'] } },
			},
			{
				displayName: 'Additional Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { operation: ['result'] } },
				options: [
					{
						displayName: 'Speak Hint',
						name: 'speakHint',
						type: 'string',
						default: '',
						description: 'Up to 300 characters: what the agent should tell the caller',
					},
					{
						displayName: 'Text Message (SMS)',
						name: 'sms',
						type: 'string',
						default: '',
						description:
							'Up to 320 characters. Orbit sends it to the caller\'s confirmed number. Links must start with https://.',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const kind = this.getNodeParameter('operation', 0) as 'variables' | 'result';

		let reply: IDataObject;
		if (kind === 'variables') {
			reply = { variables: parseJson(this, 'Variables', this.getNodeParameter('variables', 0)) as IDataObject };
		} else {
			reply = { result: parseJson(this, 'Result', this.getNodeParameter('result', 0)) as IDataObject };
			const options = this.getNodeParameter('options', 0, {}) as IDataObject;
			const speakHint = String(options.speakHint ?? '').trim();
			const sms = String(options.sms ?? '').trim();
			if (speakHint) reply.speak_hint = speakHint;
			if (sms) reply.sms = sms;
		}

		const problems = kind === 'variables' ? incomingReplyProblems(reply) : toolReplyProblems(reply);
		if (problems.length > 0) {
			throw new NodeOperationError(
				this.getNode(),
				`The reply does not meet Orbit AI's rules: ${problems.map(([where, why]) => `${where || 'reply'}: ${why}`).join('; ')}`,
			);
		}

		this.sendResponse({ body: reply, headers: { 'content-type': 'application/json' }, statusCode: 200 });

		if (items.length === 0) return [[{ json: {}, pairedItem: { item: 0 } }]];
		return [items.map((item, index) => ({ json: item.json, pairedItem: { item: index } }))];
	}
}
