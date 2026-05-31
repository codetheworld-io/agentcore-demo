# agentcore-demo

Expose AWS Lambda functions as MCP tools using Amazon Bedrock AgentCore Gateway and AWS CDK.

```
MCP Client → Cognito (auth) → AgentCore Gateway → Lambda
```

## What This Is

A minimal CDK stack that deploys a fully compliant, authenticated MCP server backed by Lambda — without writing any MCP server code. AgentCore Gateway handles `tools/list`, `tools/call`, and JWT validation. Your Lambda just runs business logic.

## Stack

- **Amazon Cognito** — machine-to-machine OAuth (client credentials flow)
- **AgentCore Gateway** — MCP server, token validation, Lambda routing
- **Lambda** — order status tool (swap in your own logic)
- **CDK** (TypeScript) — everything deployed as infrastructure as code

## Prerequisites

- AWS account with Bedrock access enabled in your target region
- Node.js 18+
- AWS CDK: `npm install -g aws-cdk`
- AWS CLI configured: `aws configure`

## Setup

```bash
git clone <this-repo> && cd agentcore-demo
npm install
```

> The Cognito domain prefix in `lib/agentcore-demo-stack.ts` must be globally unique. Change `agentcore-demo` to something else if it's already taken.

## Deploy

```bash
cdk bootstrap   # once per account/region
cdk deploy
```

The stack prints five outputs:

| Output | Description |
|---|---|
| `ClientId` | Cognito app client ID |
| `ClientSecret` | App client secret (demo only — see note below) |
| `CognitoTokenUrl` | Token endpoint for client credentials flow |
| `GatewayEndpoint` | MCP server URL |
| `UserPoolId` | Cognito user pool ID |

> **Note:** Printing `ClientSecret` as a stack output is fine for a demo but not for production. Use Secrets Manager in a real app.

## Usage

### 1. Get a token

```bash
CLIENT_CREDS=$(echo -n "<ClientId>:<ClientSecret>" | base64)

curl -X POST <CognitoTokenUrl> \
  -H "Authorization: Basic $CLIENT_CREDS" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=client_credentials&scope=agentcore-tools/tools.execute"
```

Copy the `access_token` from the response. It expires in 1 hour.

### 2. List available tools

```bash
curl -X POST <GatewayEndpoint> \
  -H "Authorization: Bearer <access_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "tools/list",
    "params": {},
    "id": "1"
  }'
```

### 3. Call a tool

```bash
curl -X POST <GatewayEndpoint> \
  -H "Authorization: Bearer <access_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "tools/call",
    "params": {
      "name": "OrderStatusTool___update_order_status",
      "arguments": {
        "orderId": "abc-1234",
        "status": "SHIPPED"
      }
    },
    "id": "2"
  }'
```

### 4. Connect an MCP client

```javascript
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'my-agent', version: '1.0.0' });

await client.connect(
  new StreamableHTTPClientTransport(new URL('<GatewayEndpoint>'), {
    requestInit: {
      headers: { Authorization: 'Bearer <access_token>' },
    },
  })
);

const { tools } = await client.listTools();
const result = await client.callTool({
  name: 'OrderStatusTool___update_order_status',
  arguments: { orderId: 'abc-1234', status: 'SHIPPED' },
});
```

Any MCP-aware client works the same way — Claude Desktop, LangGraph, CrewAI, Strands.

## Things to Know

**Tool naming.** AgentCore prefixes tool names with the target name using triple underscores. `OrderStatusTool` + `update_order_status` → `OrderStatusTool___update_order_status`.

**Lambda event shape.** Arguments arrive at the top level of the event object — `event.orderId`, not `event.arguments.orderId`.

**Token expiry.** Cognito tokens expire after 1 hour. Re-run the token request when you get an `insufficient_scope` error.

**Adding more tools.** Call `gateway.addLambdaTarget` again with a new Lambda and schema. All registered tools appear automatically under `tools/list`.

## Cleanup

```bash
cdk destroy
```

## Project Structure

```
agentcore-demo/
├── bin/
│   └── agentcore-demo.ts       # CDK app entry point
├── lib/
│   └── agentcore-demo-stack.ts # Full stack definition
├── cdk.json
└── package.json
```
