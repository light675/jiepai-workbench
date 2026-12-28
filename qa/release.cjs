'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const manifest=['开始使用.md','docs/协作与版本管理.md','docs/自动化与通知.md','docs/验收与演示.md','docs/ZTransfer-示例.json','docs/ZTransfer/断线测试.cjs','docs/ZTransfer/起点/src/server.cfg','docs/ZTransfer/起点/src/client.cfg','docs/ZTransfer/起点/protocol.md','docs/ZTransfer/起点/recovery.md','Start-Jiepai-Agent.cmd','Start-Jiepai-Demo.cmd','Start-Jiepai-Web.cmd','docs/第三方声明与评测.md','docs/部署与设备管理.md','docs/node.example.json','docs/terminal.example.json','docs/tunnel.example.json','docs/gate.example.json','docs/xterm-LICENSE.txt','docs/授权接口分析.md','docs/项目托管与自主迭代.md','docs/工程交付.md','docs/engineering.example.json','docs/知识与交接.md','docs/ws-LICENSE.txt','LICENSE','README.md','docs/运行与恢复.md','docs/开发记录.md','docs/execution.example.json','docs/overview.png','docs/tree.png','Start-Jiepai-Edge.ps1','package.json','package-lock.json','edge-server.cjs','ai-service.cjs',
  ...['index.html','app.js','data.js','dates.js','planner.js','planner.css','roles.css','roles.js','style.css','tree.css','tree.js',
    'project-studio.css','project-studio.js','studio-ui.js','studio-ui.css','global-team.js','global-team.css','crew.js',
    'role-terminal.js','role-terminal.css',
    'project-access.js','agent-client.js','agent-workflow.js','agent-demo.js','agent-roster.js','agent-view.js','agent-team.js','agent-local.js','agent-stream.js','agent-queue.js','agent-discussion.js','agent-meet.js','agent-collab.js','collaboration.css','agent-knowledge.js','agent-handover.js','knowledge.css','agent-engineering.js','agent-approval.js','engineering.css','agent-hosting.js','hosting.css','agent-capacity.js','agent-supervision.js','agent-cycles.js','agent-api-shapes.js','agent-nodes.js','agent-remote-tasks.js','agent-terminals.js','nodes.css','agent-planner.js','agent-rules.js','automation.css','agent-notifications.js','agent-breakdown.js','agent-receipt.js','agent-space.js','agent.css'].map(f=>'dist/'+f),
  ...['runtime.cjs','contracts.cts','database.cjs','maintenance.cjs','bindings.cjs','migrations/001-runtime.sql','migrations/002-simulation.sql',
    'migrations/003-teams.sql','teams.cjs','resource-policy.cjs',
    'cli.cjs','agy.cjs','role-models.cjs','opencode-profile.cjs','opencode-upstream.cjs','managed-process.cjs','permit.cjs','local-spaces.cjs','ollama-host.cjs','workbox.cjs','local-policy.cjs','local-runs.cjs','migrations/004-execution.sql',
    'actors.cjs','dependencies.cjs','cooperation.cjs','conversations.cjs','discussion-calls.cjs','meetings.cjs','queue.cjs','stream.cjs','migrations/005-cooperation.sql',
    'knowledge.cjs','context.cjs','checkpoints.cjs','skill.cjs','sync-rules.cjs','migrations/006-memory.sql',
    'engineering.cjs','engineering-permit.cjs','engineering-files.cjs','git-workspace.cjs','changesets.cjs','assurance.cjs','delivery.cjs','code-review.cjs','migrations/007-engineering.sql',
    'hosted.cjs','journal.cjs','migrations/008-hosted.sql',
    'capacity.cjs','matching.cjs',
    'coordinator.cjs','supervision.cjs','watchdog.cjs','service-host.cjs',
    'cycles.cjs','cycle-model.cjs','cycle-evidence.cjs','cycle-scheduler.cjs',
    'api-shapes.cjs','rae-bridge.py',
    'hub.cjs','hub-auth.cjs','nodes.cjs','node-wire.cjs','migrations/009-nodes.sql',
    'node-worker.cjs',
    'node-packet.cjs','worker-tools.cjs','worker-jobs.cjs',
    'node-proof.cjs','node-plans.cjs','remote-jobs.cjs',
    'ssh-access.cjs','ssh-bridge.cjs','ssh-client.cjs','ssh-gate.cjs','terminal-state.cjs','terminal-stream.cjs','terminals.cjs',
    'console.js','console.html',
    'remote-probes.cjs',
    'node-setup.cjs',
    'schedule.cjs','migrations/010-automation.sql',
    'migrations/011-studio.sql','migrations/011-crew.sql','studio.cjs','studio-plans.cjs','studio-git.cjs','crew.cjs','crew-feedback.cjs','crew-brain.cjs','crew-check.cjs','crew-peer.cjs','global-tools.cjs','global-team.cjs','crew-effort.cjs','reasoning.cjs','crew-coordination.cjs',
    'migrations/012-project-import.sql','project-import.cjs','import-reader.cjs','intake.cjs',
    'direct-work.cjs','direct-checkout.cjs','direct-sandbox.cjs','direct-search.cjs','windows-build.cjs','crew-watch.cjs','cli-network.cjs',
    'role-actions.cjs','role-mail.cjs','role-post.cjs','role-pty.cjs','role-pty.py','role-process.cjs','role-sessions.cjs','role-wire.cjs',
    'automation-policy.cjs','device-power.cjs','project-signals.cjs','rule-language.cjs','rule-evidence.cjs','rule-model.cjs','rule-scheduler.cjs',
    'recovery-fence.cjs','notice-content.cjs','notice-contract.cts','notice-simulator.cjs','notice-routes.cjs','notice-outbox.cjs','notice-delivery.cjs','notifications.cjs',
    'evaluation.cjs',
    'desktop.cjs','integrity.cjs','windows-checks.cjs','hub-assets.cjs','snapshot.cjs',
    'breakdowns.cjs',
    'delivery-proof.cjs',
    'oracle-remote.cjs','oracle-ssh.cjs','oracle-bot.cjs',
    'bounded-delivery.cjs','verified-merge.cjs','candidate-check.cjs',
    'routes.cjs','simulation.cjs','records.cjs','reviews.cjs'].map(f=>'agent/'+f)];
function verify(){
  for (const dir of ['dist','agent']) {
    const all=fs.readdirSync(path.join(root,dir),{recursive:true,withFileTypes:true});
    for (const entry of all){
      if(entry.isDirectory())continue;
      assert.ok(entry.isFile());
      const file=path.relative(root,path.join(entry.parentPath,entry.name)).replaceAll('\\','/');
      assert.ok(manifest.includes(file),'缺少发布清单项 '+file);
    }
  }
  const html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8');
  for (const asset of manifest.filter(f=>f.startsWith('dist/') && !f.endsWith('.html'))) {
    assert.ok(html.includes('"'+path.basename(asset)+'"'),'首页未引用 '+asset);
  }
  const files=manifest.map(name=>{
    const filename=path.join(root,name);
    assert.ok(fs.lstatSync(filename).isFile(),name);
    return {name,sha256:crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')};
  });
  assert.equal(new Set(manifest).size,manifest.length);
  return files;
}
if(require.main===module)console.log(JSON.stringify(verify(),null,2));
module.exports={manifest,verify};
