# n8n-nodes-orbitai

This is an n8n community node. It lets you use Orbit AI voice agents in your n8n workflows.

Orbit AI is BCM One's platform for AI voice agents that answer business phone calls. This package gives you an **Orbit AI Trigger** node that starts workflows before a call is answered, during a call, and after a call ends, and a **Respond to Orbit AI** node that sends the workflow's reply back to the agent.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

[Installation](#installation)
[Operations](#operations)
[Credentials](#credentials)
[Compatibility](#compatibility)
[Usage](#usage)
[Resources](#resources)
[Version history](#version-history)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/) in the n8n community nodes documentation.

In short: in n8n go to **Settings → Community Nodes → Install**, and enter `n8n-nodes-orbitai`.

## Operations

### Orbit AI Trigger node

| Event | Fires when | Includes |
|---|---|---|
| Pre-Call: When a Call Arrives | A call comes in, before the agent answers | Caller's number, dialled number, agent's time zone |
| Mid-Call: When a Tool Is Used During the Call | The agent's flow reaches a mid-call step that uses this workflow | Tool name and its arguments |
| Post-Call: When a Call Ends | A call ends | Call details, summary and disposition |

The trigger has no agent setting: which agents use the workflow is chosen in Orbit AI (see Tips and gotchas). Post-Call can be filtered by **Only These Dispositions**, under **Additional Options**, for example `booked, follow_up`. Leave it empty to run after every call.

### Respond to Orbit AI node

| Operation | Use after | What it does |
|---|---|---|
| Send Variables | Pre-Call | Sends up to 10 values about the caller to the agent, for example `{"customer_name": "Sam Rivera"}`. Values can be text (up to 80 characters), numbers or true/false. |
| Send Tool Result | Mid-Call | Sends the tool's result to the agent. Under **Additional Options**, an optional **Speak Hint** (up to 300 characters) tells the agent what to say, and an optional **Text Message (SMS)** (up to 320 characters) is sent to the caller. |

## Credentials

The nodes authenticate with an **Orbit key**.

### Prerequisites

- An Orbit AI account with the n8n integration enabled.
- Permission to manage integrations in Orbit AI.

### Setup

1. In Orbit AI, go to **Settings → Orbit keys for n8n** and click **Create Orbit key**.
2. Copy the key. It is only shown once. If you lose it, revoke it and create a new one.
3. In n8n, go to **Credentials → Create credential → Orbit AI API**.
4. Paste the key into **Orbit Key**.
5. Leave **Environment** as **Production** unless BCM One tells you otherwise.

## Compatibility

- Tested with n8n **2.48.4** (self-hosted).
- Requires an n8n version that supports community nodes with `n8nNodesApiVersion: 1`.
- No runtime dependencies.

## Usage

### Tips and gotchas

- **Publish the workflow first.** The trigger registers with Orbit AI when you publish the workflow and unregisters when you unpublish it. Only published workflows can be chosen in Orbit AI.
- **Choose the workflow in Orbit AI.** For Pre-Call and Post-Call, open the agent's flow, go to the agent settings → **Pre/Post-call options**, and choose the workflow. The choice takes effect right away. For Mid-Call, add a **Mid-call n8n Workflow** step to the flow, then publish the agent's flow.
- **Pre-Call and Mid-Call workflows must end with Respond to Orbit AI.** Post-Call workflows don't need it.
- **Keep Pre-Call and Mid-Call workflows fast.** The agent only waits a few seconds for a reply.
- **Send `{}` from Send Variables** when there is nothing to return, for example an unknown caller.
- **SMS links must use `https://`.**
- **Requests are signed.** The trigger rejects any request without a valid Orbit AI signature.
- **Test mode:** *Listen for test event* does not register the workflow with Orbit AI. Send any request to the test URL and the trigger outputs a sample event for the selected event type.

### Example workflows

**Greet known customers by name**
Orbit AI Trigger (*Pre-Call*) → look up `{{ $json.caller_number }}` in your CRM → Respond to Orbit AI (*Send Variables*, `{"customer_name": "..."}`).

**Check an order during the call**
Orbit AI Trigger (*Mid-Call*, Tool Name `check_order`) → look up the order → Respond to Orbit AI (*Send Tool Result*, Speak Hint "Your order has shipped and arrives tomorrow.").

**Log every call**
Orbit AI Trigger (*Post-Call*) → Google Sheets (*Append row* with `agent_name`, `caller_number`, `duration_seconds`, `summary`).

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/community-nodes/)
- [BCM One](https://www.bcmone.com/)

## Version history

### Initial release

The Orbit AI Trigger node (Pre-Call, Mid-Call and Post-Call events) and the Respond to Orbit AI node (Send Variables and Send Tool Result), with Orbit key authentication.
