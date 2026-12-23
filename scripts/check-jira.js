#!/usr/bin/env node
// Read-only check of the Jira Service Management settings in .env: finds the service desk for
// JSM_PROJECT_KEY and lists its request types. Creates nothing.
//   npm run check-jira
import 'dotenv/config';
import { JsmTickets } from '../src/tickets.js';

const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, JSM_PROJECT_KEY, JSM_REQUEST_TYPE = '' } = process.env;
const missing = ['JIRA_SITE', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JSM_PROJECT_KEY'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`);
  process.exit(1);
}

const jsm = new JsmTickets({ site: JIRA_SITE, email: JIRA_EMAIL, apiToken: JIRA_API_TOKEN, projectKey: JSM_PROJECT_KEY, requestType: JSM_REQUEST_TYPE });
try {
  const ids = await jsm.resolveIds();
  const types = await jsm.api('GET', `/rest/servicedeskapi/servicedesk/${ids.serviceDeskId}/requesttype?limit=100`);
  console.log(`Service desk ${JSM_PROJECT_KEY}: id ${ids.serviceDeskId}`);
  console.log('Request types:');
  for (const t of types.values || []) console.log(`  ${t.id === ids.requestTypeId ? '*' : ' '} ${t.name}`);
  console.log(`\nThe hotline will use: ${ids.requestTypeName}. Set JSM_REQUEST_TYPE to pick another.`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
