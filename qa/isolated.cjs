'use strict';
// Do not inherit a developer's live service options during the default regression suite.
for (const name of Object.keys(process.env)) if (name.startsWith('JIEPAI_') && name!=='JIEPAI_QA_ROOT') delete process.env[name];
process.env.JIEPAI_AGENT='0';
process.env.JIEPAI_SIMULATE='0';
process.env.JIEPAI_REAL='0';
process.env.JIEPAI_PORT='0';
