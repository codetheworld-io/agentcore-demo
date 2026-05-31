import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';
import * as agentcore from '@aws-cdk/aws-bedrock-agentcore-alpha';

export class AgentCoreDemoStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // --- Auth ---
    // Cognito user pool for machine-to-machine auth.
    // Callers get a short-lived JWT, which AgentCore validates before
    // routing any request.
    const userPool = new cognito.UserPool(this, 'AgentUserPool', {
      userPoolName: 'agentcore-demo-pool',
      selfSignUpEnabled: false,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    userPool.addDomain('AgentPoolDomain', {
      cognitoDomain: {
        domainPrefix: 'agentcore-demo', // must be globally unique
      },
    });

    const toolsExecuteScope = new cognito.ResourceServerScope({
      scopeName: 'tools.execute',
      scopeDescription: 'Allows the gateway to invoke tools on the caller\'s behalf',
    });

    const resourceServer = userPool.addResourceServer('AgentResourceServer', {
      identifier: 'agentcore-tools',
      scopes: [toolsExecuteScope],
    });

    const appClient = userPool.addClient('AgentGatewayClient', {
      generateSecret: true,
      oAuth: {
        flows: { clientCredentials: true },
        scopes: [
          cognito.OAuthScope.resourceServer(resourceServer, toolsExecuteScope),
        ],
      },
    });

    // --- Gateway ---
    // This replaces your middleware Lambda.
    // It receives requests, manages the agent loop, and routes to tools.
    const gateway = new agentcore.Gateway(this, 'DemoGateway', {
      gatewayName: 'agentcore-demo-gateway',
      authorizerConfiguration: agentcore.GatewayAuthorizer.usingCognito({
        userPool,
        allowedClients: [appClient],
        allowedScopes: ['agentcore-tools/tools.execute'],
      }),
    });

    // --- Tool: Lambda Function ---
    // This is pure business logic. No parsing, no LLM calls, no routing.
    // AgentCore calls it when the model decides to use this tool.
    const orderTool = new lambda.Function(this, 'OrderStatusFunction', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromInline(`
        exports.handler = async (event) => {
          const { orderId, status } = event.arguments;

          // In a real app, you'd call your database here.
          // AgentCore passes typed arguments directly — no JSON parsing needed.

          return {
            confirmed: true,
            orderId,
            updatedStatus: status,
            timestamp: new Date().toISOString(),
          };
        };
      `),
    });

    // --- Bind the Tool to the Gateway ---
    // This is where the magic happens. You describe the tool in JSON Schema,
    // and AgentCore compiles it into an MCP-compatible spec the model reads.
    // When the model decides to update an order, it calls this — not you.
    gateway.addLambdaTarget('OrderTarget', {
      gatewayTargetName: 'OrderStatusTool',
      description: 'Updates and retrieves the status of an order by ID.',
      lambdaFunction: orderTool,
      toolSchema: agentcore.ToolSchema.fromInline([{
        name: 'update_order_status',
        description: 'Updates an order status in the tracking system.',
        inputSchema: {
          type: agentcore.SchemaDefinitionType.OBJECT,
          properties: {
            orderId: {
              type: agentcore.SchemaDefinitionType.STRING,
              description: 'The unique identifier for the order (UUID format).',
            },
            status: {
              type: agentcore.SchemaDefinitionType.STRING,
              description: 'The new status. Must be one of: PROCESSING, SHIPPED, CANCELLED.',
            },
          },
          required: ['orderId', 'status'],
        },
      }]),
    });


    // --- Outputs ---
    // You'll need these to get a token and call the gateway.
    new cdk.CfnOutput(this, 'UserPoolId', {
      value: userPool.userPoolId,
      description: 'Cognito User Pool ID',
    });
    new cdk.CfnOutput(this, 'ClientId', {
      value: appClient.userPoolClientId,
      description: 'App client ID for token requests',
    });
    new cdk.CfnOutput(this, 'ClientSecret', {
      // unsafeUnwrap extracts the token string — only do this in demos
      value: appClient.userPoolClientSecret.unsafeUnwrap(),
      description: 'App client secret — do not do this in production',
    });
    new cdk.CfnOutput(this, 'CognitoTokenUrl', {
      value: `https://agentcore-demo.auth.${this.region}.amazoncognito.com/oauth2/token`,
    });
    new cdk.CfnOutput(this, 'GatewayEndpoint', {
      value: gateway.gatewayUrl ?? '',
      description: 'AgentCore Gateway URL',
    });
  }
}
