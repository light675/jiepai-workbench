const ICONS = {
  computer:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3m-4 0h8"/>',
  cloud:'<path d="M7 19a5 5 0 1 1 .4-10A6.6 6.6 0 0 1 20 11a4.2 4.2 0 0 1-2 8Z"/>',
  board:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16M5 9h2m4 3h2m4-4h2"/>',
  chat:'<path d="M5 18l-2 3V6a3 3 0 013-3h12a3 3 0 013 3v9a3 3 0 01-3 3H5Z"/><path d="M7 9h10M7 13h6"/>',
  stop:'<rect x="5" y="5" width="14" height="14" rx="2"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="3"/>',
  play:'<path d="M6 4l13 8-13 8z"/>',
  send:'<path d="M3 11 21 3l-8 18-2-8-8-2zm8 2L21 3"/>',
  agent:'<rect x="4" y="7" width="16" height="13" rx="4"/><path d="M12 7V3H9M9 12v2m6-2v2M2 12v3m20-3v3"/>',
  info:'<circle cx="12" cy="12" r="9.25"/><path d="M12 11v5" stroke-width="2"/><circle cx="12" cy="7.65" r="1.15" fill="currentColor" stroke="none"/>',
  moon:'<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  palette:'<path d="M12 3a9 9 0 1 0 0 18c2.1 0 2.5-1.8 1.5-3.2-1-1.6.2-3.5 2-3.5h2.2C24 14.3 21.6 3 12 3Z"/><g fill="currentColor" stroke="none"><circle cx="7" cy="13.6" r="1.35"/><circle cx="8" cy="8.6" r="1.35"/><circle cx="12.4" cy="6.8" r="1.35"/><circle cx="16.6" cy="9" r="1.35"/></g>',
  pulse:'<path d="M5 12v6m7-14v16m7-14v7" stroke-width="3.3"/>',
  tree:'<rect x="2" y="9" width="6" height="6" rx="1"/><rect x="16" y="3" width="6" height="6" rx="1"/><rect x="16" y="15" width="6" height="6" rx="1"/><path d="M8 12h4m4-6h-4v12h4"/>',
  sliders:'<path d="M4 7h5m4 0h7M4 17h9m4 0h3"/><circle cx="11" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  book:'<path d="M2 5q5-2 10 1 5-3 10-1v14q-5-2-10 1-5-3-10-1zM12 6v14"/>',
  code:'<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  cad:'<path d="m4 21 8-16 8 16M6 15q8 4 15-3M12 3v2"/><circle cx="12" cy="6" r="2"/>',
  ai:'<path d="M10 4C9 10 8 11 2 12c6 1 7 2 8 8 1-6 2-7 8-8-6-1-7-2-8-8ZM19 2v6m-3-3h6"/>',
  left:'<path d="m15 6-6 6 6 6"/>',
  list:'<path d="M9 6h12M9 12h12M9 18h12M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>',
  sub:'<path d="M5 4v10h14m-5-5 5 5-5 5"/>',
  flag:'<path d="M5 21V4q4-3 8 0t8 0v10q-4 3-8 0t-8 0"/>',
  swap:'<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
  dashboard:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  gantt:'<path d="M4 3v18h17M8 6h8M11 11h9M8 16h7"/>',
  tasks:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 2.5 2.5L16 9"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  bug:'<rect x="7" y="7" width="10" height="13" rx="5"/><path d="m9 7-2-3m8 3 2-3m-7 15v-6m-3-2H3m4 5H3m14-5h4m-4 5h4"/>',
  search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20h4"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  'chevron-right':'<path d="m9 6 6 6-6 6"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert:'<path d="M10.3 4.4a2 2 0 0 1 3.4 0l7.4 12.8a2 2 0 0 1-1.7 3H4.6a2 2 0 0 1-1.7-3zM12 9v4m0 3v.1"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  edit:'<path d="m4 20 4-.8L20 7l-3-3L5 16l-1 4Zm11-14 3 3"/>',
  folder:'<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  diamond:'<path d="m12 3 9 9-9 9-9-9z"/>',
  export:'<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
  upload:'<path d="M12 16V4m-4 4 4-4 4 4M4 15v5h16v-5"/>'
};
// Help is read-only and lives in a separate native dialog so the active editor stays mounted.
const SECTION_GUIDES = {
  agent: ['Agent 视图','这个入口已预留，具体功能还在规划中。',
    ['项目与数据','打开此视图会保留当前职业和任务，不会调用 AI 接口。'],
    ['返回项目','点击「返回项目概览」，或在侧栏选择其他板块。']],
  overview: ['项目概览','先看项目离截止日还有多久，再从待办里选出今天要做的事。',
    ['新建任务','点击右上角「新建任务」，或在页面中按 N。点项目名旁的铅笔可以调整项目日期和职业界面。'],
    ['查看进度','实线是累计完成数，虚线是按截止日期计划交付的数量。点曲线或选择日期可看当天明细。'],
    ['找到任务','按 Ctrl + K 可以查找当前项目的任务、需求、缺陷和进度记录。']],
  tasks: ['任务清单','在这里安排任务、拆分步骤、记录进展并确认完成。',
    ['整理层级','将「平铺列表」改成「按层级」可收起子任务。筛选时匹配的子任务会显示出来。'],
    ['拆分任务','点任务名称，在「批量添加子任务」中每行写一项。已有子任务可以在母任务里勾选后一起保存。'],
    ['记录进度','「记进度」每次保存一条带时间的说明。勾选状态可以完成任务，再点一次即可恢复未完成。'],
    ['撤销误操作','勾选后可以在提示消失前点「撤销」或按 Ctrl + Z。即使任务刚从筛选结果里移走，也能恢复原来的状态和完成日期。']],
  tree: ['进度树','树上只显示母任务。连线表示任务的先后关系，细分步骤汇总到各自的母任务里。',
    ['接上后续','点击节点右侧的 ＋，新任务会自动选好前置任务。在同一个节点多次添加即可形成分支。'],
    ['拆分与编辑','点「＋ 子任务」拆分步骤。点击节点名称可以改日期、编辑前置关系，或查看子任务。'],
    ['快速定位','点击「下一个未完成」逐个查看待办。选中节点后用方向键移动，Home 和 End 跳到可见分支的首尾。'],
    ['查看大图','拖动空白处平移画布。横向树下方可缩放或适应宽度，点击百分比恢复原始大小。窄窗口自动使用纵向树。']],
  gantt: ['时间图','横条表示任务周期，菱形表示里程碑，连线表示前置关系。',
    ['定位日期','选择日期后点「前往」或按回车。切换按天和按周时会保留所选日期。'],
    ['查找任务','点「定位任务」按名称或编号查找。缺少开始或截止日期的任务可从「待排期」补齐日期。'],
    ['调整排期','点击任务名或横条编辑。拖动时显示新的起止日期，按 Esc 取消。松手后可在提示消失前点「撤销」或按 Ctrl + Z。其他任务的时间保持原样。']],
  requirements: ['需求','记录项目需要交付什么，并把需求和具体任务对应起来。',
    ['新增需求','写下需求名称和验收条件，按需填写优先级、目标版本、截止日期和关联任务。'],
    ['验收需求','点名称可以回看说明。验收通过后勾选完成，需求与关联任务各自保留完成状态。']],
  defects: ['缺陷','把待修复的问题集中记录，便于按严重程度和截止日期安排处理。',
    ['写清问题','在说明中记录复现步骤、期望结果和实际结果，可同时指定严重程度与关联任务。'],
    ['跟踪修复','严重、致命或逾期的未完成缺陷会进入风险提醒。验证修复后勾选完成，复现时可取消勾选。']],
  'role-general': ['阶段进度','按任务所属阶段查看进度，便于判断接下来应把精力放在哪一步。',
    ['划分阶段','点击任务名称，在「阶段」中填写或选择名称。同名阶段会归到一起。点阶段旁的 ＋ 可以沿用该阶段添加任务。'],
    ['聚焦交付','可以只看未完成、已逾期或里程碑。筛选只隐藏不符合条件的任务，进度条仍按整个阶段计算。'],
    ['读懂进度条','分子是已完成数，分母是该组的最末级任务数。已经拆分的母任务不再重复计算。']],
  'role-student': ['学习计划','按科目整理学习任务，在近期安排中查看作业和考试。',
    ['安排考试','编辑任务时填写科目，把学习类型选为「考试」，用截止日期指定考试日。'],
    ['安排本周','「近 7 天截止」从今天算起，只数未完成的末级任务。点一天查看或添加当天的任务，再点一次返回整周。逾期考试会单独列出。'],
    ['按科目添加','科目旁的 ＋ 可以沿用该科目。选中某一天后，新任务会一并填入截止日期，保存前都能修改。科目进度始终按整个项目计算。']],
  'role-cad': ['图纸台账','每行对应一项制图任务，可以按图号、版次和出图环节查找图纸。',
    ['组合检索','例如输入「A-101 R2」，用空格分隔图号和版次。按图号排序时，A-2 会排在 A-10 前面。'],
    ['查看交付','出图环节按台账的每条任务统计，包括母任务。项目总进度单独按末级任务计算。选择「已逾期」后可继续按图号、版次和环节筛选。'],
    ['跟踪校审','在表格内直接切换出图环节。点击任务名可修改图号或版次，确认交付后再勾选完成。']],
  'role-code': ['迭代看板','按前置关系把最末级任务分为可执行、等待前置和已完成。母任务单独汇总。',
    ['定位阻塞项','点击「等待」后的任务名查看前置任务。前置任务完成后，依赖它的未完成任务会移到可执行列。'],
    ['组合检索','可搜索任务、代码分支、目标版本、关联需求或缺陷，用空格分隔多个关键词。筛选后仍按完整项目判断前置状态。'],
    ['追踪交付','可按模块和关联情况筛选。展开任务下的关联信息可以查看未解决缺陷、未验收需求和目标版本。']],
  progress: ['项目进度','完成率按最末级任务计算，每项权重相同。母任务和它的子任务不会重复计数。',
    ['计算示例','任务 A 拆成两项，任务 B 没拆。做完 A 的两项后，项目进度是 2/3，约 67%。'],
    ['确认母任务','子任务全做完后，母任务可单独确认。因此进度达到 100% 时，仍可能有母任务待确认。'],
    ['看曲线','实线累计实际完成，虚线累计按期应交付的任务。点击曲线或选择日期，再点「明细」查看当天的任务。文字进度点单独累计，不改变百分比。'],
    ['键盘选日期','聚焦曲线后用左右方向键逐日查看，按住 Shift 可跳到上一个或下一个有安排的日期或今天。按回车查看明细。'],
    ['回看记录','点「进度点」可以按时间、任务和记录内容查找，还能把筛选后的进展复制为文字。']],
  calendar: ['月历','按截止日期查看安排。实心点表示待交付，红点表示逾期，空心圈表示有已完成的任务。',
    ['查看某天','点击日期查看日程或添加任务。按住 Shift 点击日期，可直接新建当天截止的任务。'],
    ['切换月份','用左右箭头翻月，点「今天」回到本月。没有截止日期的任务请到任务清单查看。']],
  focus: ['待办任务','这里优先显示当前项目近期需要处理的未完成任务。',
    ['筛选待办','点「今天」查看今天截止的任务，点「逾期」查看超过截止日的任务。完整列表在「任务清单」。'],
    ['快速处理','点名称编辑，点右侧 ＋ 记录进度。勾选后任务会移出待办，可在任务清单里取消勾选。']],
  alerts: ['风险提醒','集中查看当前项目内临近截止、已经逾期或需要优先修复的事项。',
    ['提醒范围','未完成任务在截止前 3 天内或逾期后显示。严重、致命或逾期的未完成缺陷也会显示。'],
    ['处理提醒','点击事项名称编辑日期或状态。满足条件的记录会随数据变化自动更新。']],
  roles: ['职业界面','每个项目可以单独选择职业界面。切换后，已有任务和专属字段都会保留。',
    ['选择职业','学生可以管理科目和考试，CAD 设计师可以查图纸和版次，代码工程师可以查看前置阻塞。'],
    ['Agent 视图','目前仅开放入口，点击后保留原来的职业设置。'],
    ['回到通用','选择「通用」即可按阶段管理项目。创建新项目时也可以直接选择职业模板。']],
  projects: ['我的项目','点击项目名切换工作区，旁边的百分比是该项目的完成率。',
    ['查找项目','点击「我的项目」查看各项目的进度和交付日期。项目超过三个时，可按名称、说明或职业筛选。用上下方向键选择，按回车打开。'],
    ['开始新项目','点击「我的项目」旁的 ＋，选择空白项目、职业模板或「AI 建项目」。'],
    ['设置日期','开始日期默认为今天。可快捷选择今天、明天或 7 天后截止。截止日期和剩余天数会互相换算，0 表示今天截止。']],
  taskEdit: ['任务编辑','填写名称即可保存任务。开始日期默认是今天，截止日期可以留空。',
    ['日期与天数','剩余天数从今天起算，0 表示今天，负数表示已逾期。排期天数包含首尾两天。点击「清除」可取消截止日期。里程碑的起止日期都取截止日。'],
    ['母任务与前置任务','把任务拆成几个步骤时选「母任务」。需要排在另一项任务之后时选「前置任务」。'],
    ['批量细分','展开「批量添加子任务」，每行输入一个名称。保存后这些步骤会沿用当前任务的日期和阶段。'],
    ['保存修改','按 Ctrl + Enter 保存。关闭时若仍有修改，选择「继续编辑」可以回到表单。']],
  notes: ['进度记录','每保存一次说明就增加 1 个进度点，并自动记录时间。',
    ['记录内容','例如写下已经完成的部分、遇到的问题和下一步。历史记录可以在任务详情内展开查看。'],
    ['确认完成','进度点数量不限。任务是否完成由你单独勾选。']],
  journal: ['项目进度记录','按记录时间从新到旧汇总当前项目所有任务的进度点，包括子任务和已完成的任务。',
    ['查找进展','按任务编号、名称或记录原文查找。本周从北京时间星期一算起，近 30 天包含今天。'],
    ['跟进任务','点任务名进入编辑，点右边的 ＋ 为这项任务再记一条进度。'],
    ['整理汇报','点击「复制记录」，将全部符合条件的记录复制为纯文本，包含其他分页。']],
  appearance: ['外观设置','一台设备的同一浏览器配置下，所有项目使用同一套外观。',
    ['切换模式','可以固定日间、夜间，或跟随系统。顶栏的月亮或太阳可以直接切换日夜。'],
    ['选择颜色','点击七种主题色中的一种立即生效。「恢复默认」会切换到日间模式和绿色。']],
  api: ['AI 接口设置','填写兼容 Chat Completions 的服务地址、模型名和 API Key。保存设置时不会发送请求。',
    ['地址格式','远程服务使用 HTTPS，可填写基础地址或完整接口地址。本机回环接口可用 HTTP，密钥可以留空。'],
    ['保存范围','可选择记住地址和模型。密钥只在当前页面有效，刷新后需重填。请确认服务商可信再生成草稿。']],
  planner: ['AI 规划','可以规划新项目、为现有项目添加任务，或把一项任务拆成具体步骤。',
    ['生成草稿','核对目标、职业和日期后再点生成。所填接口会收到这些信息和相关的项目名或任务名，可能产生费用。'],
    ['保留草稿','可停止等待，保留目标和日期。返回修改目标后可回到原草稿。再次生成成功才替换上一份草稿。草稿不跨刷新保存。'],
    ['核对排期','点「需核对」逐项查看超期、越界或前置任务的日期提醒。合法的并行安排可以保留，开始晚于截止的任务需要修正。'],
    ['检查后写入','展开各项核对日期、前置关系和子任务。确认后才会写入项目，取消不会新增任务。']],
  data: ['数据管理','项目保存在当前浏览器配置里。建议定期导出 JSON 备份，尤其是在清理浏览器数据或更换电脑之前。',
    ['导出备份','可备份全部项目或仅导出当前项目，包含进度记录。接口设置和外观偏好单独保存在浏览器中。'],
    ['取回单个项目','先选择备份文件和项目，再点「添加为副本」。原来的项目仍保留，不会合并或覆盖同名任务。'],
    ['整体恢复','「导入并替换」会用文件里的全部项目替换整个工作区。请先导出当前备份。']],
  search: ['搜索项目内容','按 Ctrl + K 打开搜索，默认查找当前项目。选择「全部项目」还可以查找其他项目及其记录。',
    ['可搜内容','可以用名称、编号、说明、阶段或进度原文查找，也可以输入图号、版次、科目或代码分支。'],
    ['打开记录','按上下方向键选择，按回车打开。选择另一个项目的结果时会切换到该项目，沿用它的职业界面。']]
};
if(typeof AgentClient!=='undefined' && AgentClient.enabled){
  SECTION_GUIDES.agent=['Agent 工作空间','在同一个项目里与团队讨论、查看成员进展和交付成果。',
    ['对话工作台','新项目默认与总设计师讨论。确认开工后执行。可明确要求自动推进阶段或交给独立审核员审查。'],
    ['团队运行图','查看本轮的设备、任务和耗时。总设计师接手的问题会保留在历史记录中。点成员或「运行记录」查看时间和原因。旧项目若显示「继续调度」，点击后总设计师会先核对已有工程改动，再安排后续工作。'],
    ['项目秘书','自动整理计划和任务。修改通用项目时，秘书会通知相关成员。暂停和终止入口位于聊天界面。']];
  SECTION_GUIDES['agent-local']=['本机 CLI','使用节点上已授权的命令行模型。程序、工程目录、文件、模型和期限从节点的授权文件读取。',
    ['核对范围','执行前核对实际输入和数据去向。Codex 使用已有登录。OpenCode 按角色选择已授权工作端的模型。请核对账号、网络和费用上限。'],
    ['产物','只读交付返回原文位置和结论。修改型交付仅对副本应用原文唯一的替换。采纳进度不会合并工程。'],
    ['取消与重试','点击取消后等待进程退出回执。无法自动恢复时先在节点核实，再确认中断，按新副本重新委派。']];
  SECTION_GUIDES['agent-sources']=['工程来源','先由节点签发短期清单，再在此项目激活授权。',
    ['范围','预检只读，未列入清单的内容不会进入候选。首次新建 Git 目录需要单独确认初始化。'],
    ['保护','明确纳入的未提交文件和暂存版本分开保留在运行目录。撤回授权会停止新操作，不会删除副本。']];
  SECTION_GUIDES['agent-engineering']=['工程交付','选择来源和末级任务，定义验收条件，只编辑隔离副本。',
    ['核对','在「控制与席位」为测试工程师、审计员、总设计师分别签发凭单。只有对应成员可以登记结论，作者不能代签。'],
    ['审查','可选的 Open Code Review 在本机处理授权文本差异。模型建议不等于人工审计通过。'],
    ['交付','经用户核对后合并，业务完成需要另行采纳。失败可退回并接续修复，旧证据保留。']];
  SECTION_GUIDES['agent-versions']=['稳定版本','查看每次交付的文件、提交和核验记录。',
    ['恢复','先核对变更清单。回退形成一条新记录，遇到后续改动会保留两份并要求人工处理。'],
    ['业务复核','文件恢复与浏览器任务分开确认。原进度说明保留，后续修改或标记不一致将阻止自动改动。'],
    ['中断','中断后只核对现场。完整匹配交付版本才可补登记，完整匹配交付前才可放弃意向。']];
  SECTION_GUIDES['agent-breakdowns']=['目标拆解','给总设计师发送目标，选择「请总设计师拆解」并核对输入。也可以手工整理，成员提议需由用户核对。',
    ['确认写入','逐项核对任务、阶段、截止日期、前置关系和验收依据。首次确认只追加未完成任务。托管、执行与验收均需按各自的授权操作。'],
    ['中断恢复','若保存后中断，回来核对全部任务的内容和编号。已有任务不会重复追加，发现冲突时保留原文。']];
  SECTION_GUIDES['agent-cycles']=['自主迭代','先切换项目托管，再选择执行范围。每个项目同一时间只运行一份计划。',
    ['两种模式','阶段模式每阶段停下，确认后另行开启下一阶段。全项目模式按依赖推进到最终待签收，由你决定是否接受。'],
    ['证据','先定义逐项依据。模拟任务也会把进度写入托管主本，请使用独立演练项目。真实 CLI 需额外授权和探测。'],
    ['接管','接管会保留原始执行，停止会请求取消。先在运行监控核对进程。命令行不能原地暂停。'],
    ['修改','先预览影响。指令会让关联结果待复核，模式调整只对后续阶段生效。']];
  SECTION_GUIDES['agent-rules']=['自动化规则','托管项目可在后台按指定时间、固定周期、项目事件、条件满足或前置完成执行受控动作。',
    ['授权','先选择动作、预算和设备工作时段。总设计师只能在委托范围和席位有效期内管理自己创建的规则。'],
    ['草稿','一句话生成的草稿仍要逐项预览。设备作业和自主迭代从各自的计划预览页带入，不能输入脚本。'],
    ['执行','历史记录按稳定标识去重。每次开始前检查当前主本与时段，条件消抖、离线补跑、并发排队都受有效期约束。'],
    ['停止','停用保留再确认入口，撤销永久关闭该编号。查看执行记录并核对仍在运行的作业。']];
  SECTION_GUIDES['agent-notifications']=['通知与回执','只把核准的项目摘要发给已配置的目标。演练与已有 QQ Bot 分开记录。',
    ['连接','全局配置只保存凭据引用。甲骨文已有 Bot 必须先核实协议、授权和接收证据，检查连接不会提交正文。'],
    ['目标','先启用连接，再为各项目独立指定目标。测试目标只接收单条手动测试，项目目标可以订阅事件、日总结与定时汇报。'],
    ['回执','只对确认未被接收的消息有限重试。超时或断线后先核对原回执。Bot 接收并不代表 QQ 用户已经阅读。'],
    ['停用','旧项会冻结，修改连接或路由后需要重新授权。此处没有收令或审批入口。']];
  SECTION_GUIDES['agent-nodes']=['设备管理','自托管主控在 HTTPS 下为设备配对。请先核对地址与公钥指纹。',
    ['派工','设备先配置受控目录和适配器，用户再选可用项目、范围和时限。固定设备离线时等待，优先和候选只在授权范围内选择。'],
    ['结果','核对设备、进程、清单和验收文件。中断时先核实原作业，拿不到退出证明时保持占用。'],
    ['终端','SSH 默认关闭，另用终端密钥认证。用户可断开、关停或限时授权一个席位核对指定文件，不影响常规派工。']];
  SECTION_GUIDES['agent-shapes']=['接口分析','仅处理自有或已获授权系统的本地 HAR 文件，不连接目标服务。',
    ['采集边界','逐项授权来源、方法、静态路径和可见字段。请勿导入真实用户数据或登录记录。'],
    ['过滤','原文件在当前标签页解析。预览仅保留已授权的编号、方法、状态码和字段类型。分析工具不会获得字段名、值、真实地址或凭据。'],
    ['撤回','关闭授权会停止新的分析，保留历史脱敏结论。每名获准成员只能查看本次授权下的结果。']];
  SECTION_GUIDES['agent-supervision']=['运行监控','查看服务心跳、当前调度权和未确认的执行。',
    ['单主','代次变化后原实例不能继续派工。手动切换前先暂停调度权，核对任务检查点。'],
    ['恢复','进程号可能被复用。先核对副本、产物和实际进程。不能凭静默时长判断作业失败。'],
    ['停机','看门狗只管理自己启动的子服务。手动停止后需要从本机显式恢复。']];
  SECTION_GUIDES['agent-capacity']=['额度与预算','同一账号在多个模型和项目间共用余额。不会因新增节点而增加总量。',
    ['评测','在执行统计里筛选时间和任务类型。按预留记录计数，实际执行与模拟分开。导出只含匿名分组与汇总值，不自动上传。'],
    ['读数','使用供应方可核对的请求次数，估计和未知分别标记。额度耗尽时请保留任务，探测并核对新读数后继续。'],
    ['预算','单次、每日、会议和累计预算同时生效。并发和关键任务预留按账号生效。模拟、替身与实际调用分开。'],
    ['结算','进程退出结果不明时保留预留。点击项目流水，可核对派发依据和候选评估。']];
  SECTION_GUIDES['agent-hosting']=['项目托管',AgentClient.hub?
    '新建时选择服务器可自动托管。已有项目需要单独核对和启用。':'只有显式切换的项目才会改由运行服务保存。',
    ['切换前','核对当前项目的原始内容和未完成作业。原件留在本机，其他项目仍由原浏览器保存。'],
    ['托管中','个人界面与 Agent 共用一份主本。关闭标签页不影响服务。离线、修订不一致或来源待核对时，保留草稿并刷新。'],
    ['退回','先导出最新项目并重新选择该文件核对。附加依赖、任务运行和授权信息需单独保留。']];
  if(AgentClient.hub){
    SECTION_GUIDES['hub-project']=['项目数据位置','登录主控后，尚未托管的项目仍保存在这台电脑的当前浏览器中。',
      ['新建项目','选择「服务器」并创建后，只发送新项目的记录，自动核对、预备和启用托管。本机保留初始副本，不上传工程文件。'],
      ['已有项目','从「迁移到甲骨文」进入并点「检查当前项目」会把该项目内容发给服务器核对。请事先移除密码和密钥。'],
      ['确认切换','核对项目和任务，备份并预备，再确认启用。服务器随后保存修改，本机仍保留切换前的原件。'],
      ['待核对','切换中、断线或修订不一致时，请在原浏览器重新核对主本。其他项目不会一起迁移。']];
    SECTION_GUIDES['windows-history']=['Windows 测试记录','这里仅展示当前托管项目的 Windows 隔离样例记录。',
      ['发起测试','可在这里选择任务并申请隔离样例。左下角「甲骨文」菜单内的 Windows 测试开关仅对开启时选中的项目生效，关闭或断线即撤销。'],
      ['如何解读','每次请求只显示最新状态。记录中的修订号对应发起时的项目，任务名称取自当前修订。'],
      ['验收范围','通过只说明隔离样例的检查通过，不代表业务验收，也不会改变任务状态。']];
  }
  SECTION_GUIDES['agent-releases']=['工程交付','按阶段查看团队交付和手动保存的版本。',
    ['保留历史','每次保存都生成新版本。点击查看，可下载当时的记录和所附文件。'],
    ['版本库','启用后，桌面端使用本机登录的 GitHub 账号，在单独的私有仓库中保存这些版本。']];
  SECTION_GUIDES['agent-progressNotice']=['进度通知','设置项目秘书记录摘要的时间间隔。异常另行记录。',
    ['通知范围','当前只保留 DSH QQ Bot 接口数据，尚未发到 QQ。全员群的工作汇报独立运行。']];
  SECTION_GUIDES['agent-coop']=['项目协作','只管理当前项目。独立运行数据与个人项目分开保存。',
    ['派工与依赖','先核对项目目录。附加前置须全部通过，母任务仍需在原项目手动确认。租约失联须先核对旧作业。'],
    ['指令与通知','抄送的有效要求会让旧结果待复核。只有指定的接收人能读取本会话附件。'],
    ['专题会','独立首轮锁定后再讨论，保留异议。总设计师的授权席位负责最后裁决。用户可随时终止。'],
    ['控制与席位','凭单限项目、成员、团队修订与有效期。请勿把凭单粘贴进聊天。命令行任务中途停止后只能新开运行。']];
  SECTION_GUIDES['agent-knowledge']=['工程知识库','先保存草稿，再核对来源、内容和适用范围。批准后才可用于任务。',
    ['作用范围','项目目标由用户确认。团队规范由有权限的人审批。个人资料归指定成员，跨项目只共享用户确认的全局条目。'],
    ['交换规则','手动选取对应目录的 AGENTS.md 进行比较。下载后请重新选择已写入的文件核对。双向变化需先合并。'],
    ['技能','仅支持无外部工具的文本模板。当前版本通过沙箱测试、总设计师签署后方可启用。撤回会保留旧版。']];
  SECTION_GUIDES['agent-context']=['任务上下文','选择任务和材料，查看装配结果。在本机 CLI 确认页核对实际模型输入。',
    ['自动与手工','手工仅加载已勾选版本。目录规则以实际文件范围为准。版本更新后需重新选定。'],
    ['限制','按 UTF-8 字节核算附加资料，超出的可选条目整份省略。验收、授权、目标与指令仍然有效。']];
  SECTION_GUIDES['agent-handover']=['运行交接','暂停、运行结束、验收及中断会自动保留检查点，也可手工补充待办。',
    ['换人或换模型','先核对现场，匹配后可加入对应任务上下文。下一次执行仍需按授权范围重新预览。'],
    ['验证对象','核对委派版本、交付摘要、源文件和作业副本。验证通过仅证明记录与现场一致。']];
  SECTION_GUIDES['agent-chat']=['会话','和总设计师讨论方案或分析工程时，团队不会修改工程。图片只供会话查看。',
    ['开始执行','在总设计师会话中点「开始执行」。首次使用时确认可信工程并授权，再选择当前阶段或连续执行，发送开工指令。角色将使用各自配置的 CLI 读写文件、执行命令和运行测试。'],
    ['文字指令','以「开始执行」或「自动下一阶段」开头也能开工。首次会提示授权，请核对保留的原文后再次发送。用「请审查」发起审查。'],
    ['撤销授权','团队完成或终止工作后，在同一入口撤销。已写入的文件会保留。'],
    ['传递指令','如内容影响计划，请勾选抄送选项。Ctrl + Enter 发送。'],['引用任务','选中任务后，该任务随消息一起记录。']];
  SECTION_GUIDES['agent-team']=['团队与资源','使用模板会重新分配成员身份。如需保留私聊和任务归属，直接编辑原成员。',
    ['成员','总设计师只有一位。先把常驻成员设为接管候选并保存，再从这位成员的资料里确认接管。临时成员释放前先处理运行和待验收任务。'],
    ['资源','填写账号别名，设置节点与模型，再在成员里授权。相同账号始终用同一个别名。不要在任何输入框里填密码或密钥。'],
    ['权限','预览查看成员和各节点的共同权限。模拟检查不会连接外部服务，也不能证明模型真实可用。'],
    ['模板与版本','导出只保留职责、组织结构和预算等通用设置。停用不会删除版本。还原会将所选版本作为新版本启用。']];
  SECTION_GUIDES.roles=SECTION_GUIDES.roles.map(v=>Array.isArray(v)&&v[0]==='Agent 视图'?['Agent 视图','进入独立工作空间并保留职业。']:v);
}
function helpButton(topic, label) {
  const key = topic === 'role' ? 'role-' + activeRole() : topic;
  const guide = SECTION_GUIDES[key];
  if (!guide) return '';
  const title = esc((label || guide[0]) + '说明');
  return '<button type="button" class="help-button" data-help="' + key + '" aria-haspopup="dialog" aria-controls="section-help" aria-label="' +
    title + '" title="' + title + '">' + icon('info') + '</button>';
}
function showSectionHelp(trigger) {
  const guide = SECTION_GUIDES[trigger.dataset.help];
  if (!guide) return;
  const [title,intro,...steps] = guide;
  const help = $('#section-help');
  $('#help-title').textContent = title + '说明';
  $('#help-intro').textContent = intro;
  $('#help-steps').innerHTML = steps.map(([label,detail])=>'<div><dt>' + esc(label) + '</dt><dd>' + esc(detail) + '</dd></div>').join('');
  help.showModal();
  help.scrollTop = 0;
}
function editorGuide(title) {
  if (title==='Windows 测试记录') return 'windows-history';
  if (title==='项目进度记录') return 'journal';
  if (title.endsWith(' · 交付明细')) return 'progress';
  if (title==='定位任务' || title==='待排期任务') return 'gantt';
  const form = dialog.querySelector('form');
  if(form?.id==='ag-team')return 'agent-team';
  if(form?.id==='ag-local'||form?.id==='ag-cli-check')return 'agent-local';
  if(form?.classList.contains('ag-form'))return 'agent';
  if (form?.id === 'record-form') return form.dataset.kind === 'tasks' ? 'taskEdit' : form.dataset.kind;
  const forms = {'planner-form':'planner','planner-preview':'planner','planner-config-form':'api','project-form':'projects','progress-form':'notes'};
  const headings = {'切换项目':'projects','切换职业界面':'roles','外观设置':'appearance','数据管理':'data','导入工作区备份':'data','无法导入备份':'data','项目风险提醒':'alerts','搜索项目内容':'search'};
  return forms[form?.id] || headings[title] || (title.endsWith(' · 截止任务') ? 'calendar' : '');
}
function setupHelp() {
  const label = $('.nav-label');
  label.firstElementChild.insertAdjacentHTML('afterend',helpButton('projects'));
  const guides = {appearance:'appearance',planner:'api',settings:'data'};
  for (const control of document.querySelectorAll('.sidebar-footer .nav-link')) {
    const row = document.createElement('div');
    row.className = 'nav-section';
    control.before(row);
    row.append(control);
    row.insertAdjacentHTML('beforeend',helpButton(guides[control.dataset.action]));
  }
  const help = $('#section-help');
  help.querySelector('[data-help-close]').addEventListener('click',()=>help.close());
  help.addEventListener('click',event=>{
    if (event.target!==help) return;
    const r = help.getBoundingClientRect();
    if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) help.close();
  });
}

const VIEWS = {
  overview: ['项目概览','dashboard'], tasks:['任务清单','list'], tree:['进度树','tree'], gantt:['时间图','gantt'],
  role:['阶段进度','layers'], agent:['Agent 视图','agent'], requirements:['需求','layers'], defects:['缺陷','bug']
};
const $ = selector => document.querySelector(selector);
const dialog = $('#dialog');
const content = $('#content');
let storageWarning = '';
let storedValue = null;
let protectedExample = false;
let damagedOriginal = null;
function loadWorkspace() {
  try {
    const data = ProjectAccess.read();
    storedValue = data.raw;
    if (data.invalid) throw Error('工作区格式异常');
    return data.workspace ?? demoWorkspace();
  } catch {
    protectedExample = true;
    damagedOriginal = storedValue;
    storageWarning = '无法读取本地数据。正在显示只读示例，请在数据管理中恢复备份。';
    return demoWorkspace();
  }
}
let state = loadWorkspace();
let view = 'overview';
let filters = {};
let scale = 'day';
let ganttOffset = 0;
let toastTimer;
const currentProject = () => state.projects.find(p => p.id === state.selected);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const icon = key => '<span data-icon="' + key + '"></span>';
function hydrate(container) {
  container.querySelectorAll('[data-icon]:empty').forEach(el => {
    const drawing = ICONS[el.dataset.icon];
    if (drawing) el.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + drawing + '</svg>';
  });
}
// Only a paired desktop mounts this menu. These are ordinary same-origin links:
// the host cancels the four exact, user-initiated navigations in the same window.
window.JiepaiWorkspace=(()=>{
  let trigger,menu,cloud=false,phase='ready',message='',winProject='';
  const states={ready:'',offline:'连接已断开',starting:'正在连接…',testing:'Windows 测试中',cancelling:'正在取消测试…'};
  const footer=$('.sidebar-footer'),saved=$('#save-status');
  const links=()=>[...menu.querySelectorAll('a')].filter(x=>!x.inert&&x.getClientRects().length);
  function position(){
    if(menu.hidden)return;
    const r=trigger.getBoundingClientRect();
    if(!r.width||r.bottom<0||r.top>innerHeight)return hide();
    const x=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8));
    const before=r.top-menu.offsetHeight-6;
    const y=before>=8?before:Math.min(r.bottom+6,innerHeight-menu.offsetHeight-8);
    menu.style.left=Math.round(x)+'px';
    menu.style.top=Math.max(8,Math.round(y))+'px';
  }
  function hide(refocus=false){
    if(!menu||menu.hidden)return;
    menu.hidden=true;
    trigger.setAttribute('aria-expanded','false');
    if(refocus)trigger.focus({preventScroll:true});
  }
  function show(){
    if(document.querySelector('dialog[open]'))return;
    menu.hidden=false;
    trigger.setAttribute('aria-expanded','true');
    position();
    menu.querySelector('[aria-checked=true]').focus({preventScroll:true});
  }
  function attach(){
    // The Agent rail is re-rendered independently of the project sidebar.
    const target=content.querySelector('.ag-rail-foot')||content.querySelector('.ag-project')||footer;
    if(trigger.parentElement!==target)target.append(trigger);
    position();
  }
  function update(){
    const label=cloud?'甲骨文':'本地工作区';
    const save=saved.textContent==='本地工作区'?'尚未保存项目':saved.textContent;
    const issue=/异常|保护原件/.test(save);
    const detail=message||states[phase];
    const note=issue?save:phase==='ready'?(/测试/.test(message)?message:save):states[phase];
    trigger.dataset.cloud=String(cloud);
    trigger.dataset.tone=issue||phase==='offline'?'error':phase!=='ready'?'working':
      /离线|待核对|未通过|失败/.test(note)?'warning':'normal';
    trigger.setAttribute('aria-label',label);
    trigger.title=[label,detail,save].filter(Boolean).join(' · ');
    trigger.querySelector('#workspace-label').textContent=label;
    trigger.querySelector('#workspace-note').textContent=note;
    menu.dataset.state=phase;
    for(const link of menu.querySelectorAll('[role=menuitemradio]')){
      link.setAttribute('aria-checked',String(link.dataset.workspace===(cloud?'cloud':'local')));
    }
    const testing=menu.querySelector('[data-workspace=windows]');
    const retry=menu.querySelector('[data-workspace=retry]');
    const prior=menu.contains(document.activeElement);
    menu.querySelector('.ws-tools').hidden=!cloud||phase==='starting';
    testing.hidden=phase==='offline';
    retry.hidden=phase!=='offline';
    testing.inert=phase==='cancelling';
    testing.setAttribute('aria-disabled',String(testing.inert));
    testing.setAttribute('aria-checked',String(!!winProject));
    testing.title=winProject?'当前授权项目 · '+winProject+'。点击关闭并停止测试。':'仅允许当前甲骨文项目按需反向连接，运行本机自带的 WindowsSmoke 隔离样例。关闭客户端或断线后自动关闭。';
    testing.lastElementChild.textContent=phase==='testing'?'关闭并取消测试':
      phase==='cancelling'?'正在关闭…':winProject?'Windows 测试 · 开':'Windows 测试 · 关';
    // Healthy save status already appears on the switch. Keep the menu compact.
    menu.querySelector('.ws-details').hidden=phase==='ready'&&!issue&&note===save;
    menu.querySelector('.ws-message').textContent=detail;
    menu.querySelector('.ws-saved').textContent=save;
    position();
    if(prior&&!menu.hidden&&!links().includes(document.activeElement))
      menu.querySelector('[aria-checked=true]').focus({preventScroll:true});
  }
  function mount(){
    const template=$('#workspace-template').content.cloneNode(true);
    hydrate(template);
    trigger=template.querySelector('#workspace-switch');
    menu=template.querySelector('#workspace-menu');
    saved.closest('.local-state').hidden=true;
    document.body.append(menu);
    attach();
    new MutationObserver(attach).observe(content,{childList:true,subtree:true});
    new MutationObserver(update).observe(saved,{childList:true,characterData:true,subtree:true});
    trigger.addEventListener('click',()=>menu.hidden?show():hide(true));
    // Let Chromium activate the original link before dismissing the menu.
    menu.addEventListener('click',event=>{
      if(event.target.closest('a[data-workspace]'))setTimeout(()=>hide(true),0);
    });
    document.addEventListener('keydown',event=>{
      if(event.isComposing||event.defaultPrevented)return;
      if(menu.hidden){
        if(event.target===trigger&&['ArrowUp','ArrowDown'].includes(event.key)){
          event.preventDefault();show();
        }
        return;
      }
      if(event.key==='Tab'){hide(true);return;}
      if(!['Escape','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
      event.preventDefault();
      event.stopPropagation();
      if(event.key==='Escape')return hide(true);
      const items=links(),i=items.indexOf(document.activeElement);
      const next=event.key==='Home'?0:event.key==='End'?items.length-1:i+(event.key==='ArrowUp'?-1:1);
      items[(next+items.length)%items.length]?.focus();
    },true);
    const outside=event=>{
      if(!menu.hidden&&!menu.contains(event.target)&&!trigger.contains(event.target))hide();
    };
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    document.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
    window.addEventListener('blur',()=>hide());
  }
  function enable(isCloud){
    if(typeof isCloud!=='boolean')return false;
    if(!trigger)mount();
    if(cloud!==isCloud){phase='ready';message='';hide();}
    cloud=isCloud;update();
    return true;
  }
  function status(state,text='',project=''){
    if(!trigger||!Object.hasOwn(states,state)||typeof text!=='string')return false;
    winProject=typeof project==='string'?project:'';
    phase=state;message=text.trim().slice(0,256);
    update();
    return true;
  }
  // The other workspace's connection must never replace local save feedback.
  function remote(state){
    const names={connecting:'连接中…',ready:'已连接',offline:'未连接'};
    if(!menu||cloud||!Object.hasOwn(names,state))return false;
    menu.dataset.remote=state;
    const caption=menu.querySelector('.ws-remote');
    caption.textContent=names[state];caption.hidden=false;
    position();
    return true;
  }
  return Object.freeze({enable,status,remote});
})();
function dismissToast() {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.classList.remove('show');
  el.replaceChildren();
}
function toast(message,undo) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.textContent = message;
  el.classList.add('show');
  const schedule = () => {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(dismissToast,undo ? 8000 : 3400);
  };
  if (undo) {
    const revert = document.createElement('button');
    revert.type = 'button';
    revert.textContent = '撤销';
    revert.title = '撤销 · Ctrl + Z';
    revert.setAttribute('aria-keyshortcuts','Control+Z Meta+Z');
    revert.onclick = () => { dismissToast(); undo(); };
    revert.onfocus = revert.onpointerenter = () => clearTimeout(toastTimer);
    revert.onblur = revert.onpointerleave = () => {
      if (revert.isConnected && !revert.matches(':focus,:hover')) schedule();
    };
    el.append(revert);
  }
  schedule();
}
function save(next, restore = false, expected = storedValue) {
  try {
    if (storageWarning && !restore) {
      toast('本地数据读取异常，已阻止覆盖。请在数据管理中恢复备份。');
      return false;
    }
    const updated = ProjectAccess.commit(next,expected,{restore});
    storedValue = updated.raw;
    state = updated.workspace;
    storageWarning = '';
    protectedExample = false;
    damagedOriginal = null;
    if ($('#toast button')) dismissToast();
    $('#save-status').textContent = '已保存到本机';
    if(!restore&&typeof ProjectStudio!=='undefined')ProjectStudio.saved();
    if(!restore&&typeof AgentQueue!=='undefined'&&AgentClient.enabled)
      queueMicrotask(()=>AgentQueue.saved().catch(()=>{}));
    return true;
  } catch (error) {
    toast(error.code==='STALE_WORKSPACE'?error.message:'浏览器无法写入本地存储，本次修改未保存。');
    return false;
  }
}
// Coordinate every writer when the service or a past binding is present, including tabs on the disabled UI.
// Preserve immediate saves in a personal-only profile. Agent application uses save() inside the same lock.
async function persist(next,restore=false) {
  const original=state, expected=storedValue;
  try {
    if (!ProjectAccess.needsLock()) return save(next,restore,expected);
    return await ProjectAccess.exclusive(async()=>{
      if (state!==original) { toast('工作区已更新，请核对后重试。'); return false; }
      if(typeof AgentHosting!=='undefined'&&ProjectAccess.coordinated()){
        const result=await AgentHosting.persist(next,expected,restore);
        if(result!==null)return result;
      }
      return ProjectAccess.guarded(next,expected,()=>save(next,restore,expected),{recover:restore && !!storageWarning});
    },false);
  } catch (error) {
    toast(error.code==='STALE_WORKSPACE'||error.hosting?error.message:'当前无法协调标签页写入，操作未保存。请关闭冲突页面后重试。');
    return false;
  }
}
function changeProject(transform) {
  const next = structuredClone(state);
  transform(next.projects.find(p => p.id === next.selected));
  return persist(next);
}
// Only a single direct edit is reversible. Never replay a stale workspace snapshot.
async function quickEdit(kind,id,patch,message) {
  const original = currentProject()[kind].find(item=>item.id===id);
  if (!original) return false;
  if (!await changeProject(project=>Object.assign(project[kind].find(item=>item.id===id),patch))) return false;
  const revision = state;
  toast(message,async ()=>{
    if (state!==revision) return toast('项目已更新，无法撤销之前的操作。');
    const restored = await changeProject(project=>{
      const item = project[kind].find(item=>item.id===id);
      for (const key of Object.keys(patch)) {
        if (Object.hasOwn(original,key)) item[key] = original[key];
        else delete item[key];
      }
    });
    if (restored) {
      redrawRecords();
      toast('已撤销 · ' + recordNumber(kind,original));
    }
  });
  return true;
}
function redrawRecords() {
  const viewport = $('.gantt-scroll,.table-wrap');
  const left = viewport?.scrollLeft, top = viewport?.scrollTop;
  const focused = document.activeElement;
  const selector = '[data-change=completion]';
  const index = focused.matches(selector) ? [...content.querySelectorAll(selector)].indexOf(focused) : -1;
  render();
  if (viewport) $('.gantt-scroll,.table-wrap')?.scrollTo(left,top);
  if (index!==-1) {
    const controls = [...content.querySelectorAll(selector)];
    const same = controls.find(el=>el.dataset.id===focused.dataset.id && el.dataset.kind===focused.dataset.kind);
    const rect = same?.getBoundingClientRect();
    const target = rect && rect.top>=0 && rect.bottom<=innerHeight ? same : controls[Math.min(index,controls.length-1)];
    (target || content).focus({preventScroll:true});
  }
}
const shortDate = new Intl.DateTimeFormat('zh-CN', {month:'numeric',day:'numeric',timeZone:'UTC'});
const dateLabel = date => date ? shortDate.format(new Date(dayNumber(date) * DAY)) : '—';
const recordNumber = (kind, item) => KINDS[kind].id + '-' + String(item.number).padStart(2,'0');
const daysRemaining = due => dayNumber(due) - dayNumber(today());
const isLate = item => item.status !== 'done' && item.due && item.due < today();
const ratio = (value, total) => total ? Math.round(value / total * 100) : 0;
const badge = ([label, tone]) => '<span class="badge tone-' + tone + '">' + esc(label) + '</span>';
function completionControl(kind, item, compact = false) {
  const completed = item.status === 'done';
  const label = completed ? '标记未完成' : '标记已完成';
  return '<label class="completion-control tone-' + (completed ? 'mint' : 'violet') + '"><input type="checkbox" data-change="completion" data-kind="' +
    kind + '" data-id="' + esc(item.id) + '" aria-label="' + label + ' · ' + esc(item.title) + '" title="' + label +
    '"' + (completed ? ' checked' : '') + '>' + (compact ? '' : '<span>' + RECORD_STATUS[item.status][0] + '</span>') + '</label>';
}
async function setCompletion(kind, id, completed) {
  if (!Object.hasOwn(KINDS, kind)) return;
  const record = currentProject()[kind].find(item => item.id === id);
  if (!record) return;
  const status = completed ? 'done' : 'todo';
  const patch = {status};
  if (kind==='tasks') patch.completedOn = completed ? record.completedOn || today() : '';
  await quickEdit(kind,id,patch,recordNumber(kind,record)+' 已标记为'+RECORD_STATUS[status][0]);
  redrawRecords();
}
function button(label, action, symbol = '', style = '', attrs = '') {
  return '<button type="button" class="button ' + style + '" data-action="' + action + '" ' + attrs + '>' + (symbol ? icon(symbol) : '') + esc(label) + '</button>';
}
function pageHeader(title, description, actions) {
  return '<div class="page-head"><div><div class="help-heading"><h1>' + title + '</h1>' + helpButton(view) + '</div><p>' + description + '</p></div><div class="page-actions">' + actions + '</div></div>';
}
function panelHeader(title, description, action = '') {
  return '<div class="panel-head"><div><div class="help-heading"><h2>' + title + '</h2>' + helpButton('role',title) + '</div><p>' + description + '</p></div>' + action + '</div>';
}
function empty(message, action = '') {
  return '<div class="empty"><p>' + esc(message) + '</p>' + action + '</div>';
}
function recordLink(kind, item) {
  return '<button type="button" class="text-button" data-action="record" data-kind="' + kind + '" data-id="' + esc(item.id) + '">' + esc(item.title) + '</button>';
}
function progressButton(task) {
  return button('记进度','progress','plus','ghost','data-id="' + esc(task.id) + '" aria-label="记进度 · ' + esc(task.title) + '"');
}
function route(next, initialFilters = {}) {
  if(typeof AgentSpace!=='undefined')AgentSpace.capture(next);
  filters = initialFilters;
  closeMenu();
  if (location.hash === '#' + next) {
    render(next);
    return;
  }
  history.pushState(null, '', '#' + next);
  render(next);
  window.scrollTo(0, 0);
}
function syncRoute() {
  closeMenu();
  const hash = location.hash.slice(1);
  filters = {};
  render(Object.hasOwn(VIEWS, hash) ? hash : 'overview');
}
window.addEventListener('popstate', syncRoute);
window.addEventListener('hashchange', () => { if (location.hash.slice(1) !== view) syncRoute(); });
function render(next = view) {
  if(view==='agent' && next!=='agent' && typeof AgentSpace!=='undefined')AgentSpace.detach();
  if (drag) cancelDrag();
  trendObserver?.disconnect();
  view = next;
  const project = currentProject();
  const spec = ROLES[activeRole()];
  VIEWS.role = [spec.title, activeRole() === 'general' ? 'flag' : spec.icon];
  $('#role-control').innerHTML = '<button class="role-control" data-action="roles" title="切换职业界面">' +
    icon(spec.icon) + '<span>' + spec.name + (activeRole()==='general' ? '视图' : '') + '</span>' + icon('swap') + '</button>' + helpButton('roles');
  $('#navigation').innerHTML = Object.entries(VIEWS).map(([key, [title, symbol]]) =>
    '<div class="nav-section"><a href="#' + key + '" class="nav-link' + (key === view ? ' active' : '') + '"' + (key === view ? ' aria-current="page"' : '') + '>' +
    icon(symbol) + esc(title) + (key === 'tasks' ? '<small>' + project.tasks.filter(t => t.status !== 'done').length + '</small>' : '') + '</a>' + helpButton(key) + '</div>').join('');
  const projects = $('#project-control');
  const previous = projects.querySelector('.current')?.dataset.id;
  const scroll = projects.scrollTop;
  projects.innerHTML = state.projects.map(p => {
    const {percent,total} = progressTotals(leafTasks(p));
    return '<button class="nav-link project-link' + (p.id === state.selected ? ' current' : '') +
      '" data-action="switch-project" data-id="' + esc(p.id) + '" title="' + esc(p.name) + '"' + (p.id===state.selected?' aria-current="true"':'') + '><span class="project-dot" data-role="' + p.role + '"></span><span>' + esc(p.name) +
      '</span><small>' + (total ? percent + '%' : '—') + '</small></button>';
  }).join('') + '<button class="nav-link add-project" data-action="new-project">' + icon('plus') + '新建项目</button>';
  $('#current-name').textContent = project.name;
  $('#breadcrumb').textContent = VIEWS[view][0];
  document.title = project.name + ' · ' + VIEWS[view][0] + ' · 节拍';
  $('#save-status').textContent = storageWarning ? '数据异常 · 已保护原件' : storedValue ? '已保存到本机' : '本地工作区';
  if(!storageWarning&&typeof AgentHosting!=='undefined')AgentHosting.status();
  const alerts = risks(project);
  $('#alerts-trigger i').hidden = alerts.length === 0;
  $('#alerts-trigger').setAttribute('aria-label', '风险提醒，共 ' + alerts.length + ' 条');
  if (view === 'overview') {
    const trend = trendModel(project,leafTasks(project));
    content.innerHTML = overview(project, alerts, trend);
    bindTrend(content,trend);
  }
  else if (view === 'gantt') {
    content.innerHTML = ganttView(project);
    positionTimeline();
  }
  else if (view === 'tree') content.innerHTML = treeView(project);
  else if (view === 'role') content.innerHTML = roleView(project);
  else if (view === 'agent') content.innerHTML = agentView();
  else content.innerHTML = recordsView(project, view);
  if (storageWarning) content.insertAdjacentHTML('afterbegin','<div class="storage-banner" role="alert"><span>' +
    esc(storageWarning) + '</span>' + button('数据管理','storage-warning','database') + '</div>');
  hydrate(document);
  if (previous===state.selected) projects.scrollTop = scroll;
  else revealProject(projects);
  if (view === 'tree') treeMounted(project);
}
function revealProject(list) {
  const selected = list.querySelector('.current,.selected');
  if (!selected || !list.clientHeight) return;
  const item = selected.getBoundingClientRect(), panel = list.getBoundingClientRect();
  if (item.top<panel.top || item.bottom>panel.bottom) list.scrollTop += item.top-panel.top-(panel.height-item.height)/2;
}
function risks(project) {
  const taskRisks = project.tasks.filter(t => t.status !== 'done' && t.due && daysRemaining(t.due) <= 3).map(t => ({
    kind: 'tasks', item: t, tone: isLate(t) ? 'rose' : 'amber', symbol: isLate(t) ? 'alert' : 'clock',
    note: isLate(t) ? '已逾期 ' + (-daysRemaining(t.due)) + ' 天' : daysRemaining(t.due) === 0 ? '今天截止' : daysRemaining(t.due) + ' 天后截止',
    priority: isLate(t) ? 2 : 3
  }));
  const bugRisks = project.defects.filter(d => d.status !== 'done' && (['critical','major'].includes(d.severity) || isLate(d))).map(d => ({
    kind: 'defects', item: d, tone: d.severity === 'critical' || isLate(d) ? 'rose' : 'amber', symbol: 'bug',
    note: SEVERITIES[d.severity][0] + '缺陷' + (isLate(d) ? ' · 已逾期' : ''),
    priority: d.severity === 'critical' ? 1 : 2
  }));
  return [...taskRisks, ...bugRisks].sort((a,b) => a.priority - b.priority || (a.item.due || '9999').localeCompare(b.item.due || '9999'));
}
function riskList(rows) {
  return rows.length ? '<div class="risk-list">' + rows.map(({kind,item,tone,symbol,note}) =>
    '<button type="button" class="risk-row" data-action="record" data-kind="' + kind + '" data-id="' + esc(item.id) + '"><span class="risk-mark tone-' + tone + '">' + icon(symbol) +
    '</span><span class="risk-info"><strong>' + esc(item.title) + '</strong><small>' + esc(note) + '</small></span>' + icon('chevron-right') + '</button>').join('') + '</div>' : empty('当前没有风险提醒。');
}
let calendarOffset = 0;
let trendObserver;
function trendModel(project,rows) {
  const now = dayNumber(today());
  const plan = new Map(), actual = new Map();
  let from = now-5, until = now+1, missing = 0, undated = 0;
  function include(day) {
    from = Math.min(from,day);
    until = Math.max(until,day);
  }
  function record(map,day) {
    include(day);
    map.set(day,(map.get(day)||0)+1);
  }
  for (const date of [project.start,project.due]) if (date && isDate(date)) include(dayNumber(date));
  for (const t of rows) {
    if (t.due && isDate(t.due)) {
      record(plan,dayNumber(t.due));
      if (t.start && isDate(t.start)) include(dayNumber(t.start));
    } else missing++;
    if (t.status==='done') {
      if (t.completedOn && isDate(t.completedOn) && dayNumber(t.completedOn)<=now) record(actual,dayNumber(t.completedOn));
      else undated++;
    }
  }
  const events = [...new Set([...plan.keys(),...actual.keys(),now])].sort((a,b)=>a-b);
  const span = until - from;
  return {rows,now,from,until,span,plan,actual,missing,undated,events};
}
function trendReading(model,day) {
  const {plan,actual,now} = model;
  return '当日到期 ' + (plan.get(day)||0) + ' · 实际完成 ' + (day>now ? '—' : actual.get(day)||0);
}
function chartFor(model) {
  const {now,from,until,plan,actual,missing,undated} = model;
  const notes = [];
  if (missing) notes.push(missing + ' 项未设截止日期，未计入计划');
  if (undated) notes.push(undated + ' 项缺少有效完成日期，未计入曲线');
  const note = notes.length ? '<div class="trend-note">' + notes.join(' · ') + '</div>' : '';
  if (!plan.size && !actual.size) return '<div class="start-here">暂无可绘制的计划或完成记录' + note + '</div>';
  return '<div class="chart-key"><span>累计完成</span><span>累计计划交付</span></div>' +
    '<svg class="trend" tabindex="0" role="slider" aria-label="查看每日交付，按回车打开明细" aria-valuemin="0" aria-valuemax="' + model.span + '"></svg>' +
    '<div class="trend-detail"><div class="trend-date"><input type="date" aria-label="查看单日计划与实际完成" min="' + dateOf(from) + '" max="' + dateOf(until) + '" value="' + dateOf(now) + '">' +
    '<button type="button">今天</button></div><button type="button" data-action="trend-day" aria-haspopup="dialog">' +
    '<span></span>明细' + icon('chevron-right') + '</button></div>' + note;
}
function drawTrend(svg,model) {
  const {rows,now,from,until,span,plan,actual} = model;
  const max = Math.max(rows.length,1);
  // Keep the type size independent of the chart width.
  const left = Math.max(23,9+String(max).length*7);
  const right = Math.max(left+1,svg.clientWidth-12);
  const x = day=>left + (day-from) / span * (right-left);
  const y = n=>Math.round((132 - n/max * 108)*10)/10;
  const ticks = Math.min(max,4);
  const grid = Array.from({length:ticks+1},(_,i)=>{
    const tick = Math.round(max/ticks * i);
    return '<line x1="' + left + '" y1="' + y(tick) + '" x2="' + right + '" y2="' + y(tick) + '"/><text x="' + (left-7) + '" y="' + (y(tick)+4) + '" text-anchor="end">' + tick + '</text>';
  }).join('');
  const crossYear = dateOf(from).slice(0,4)!==dateOf(until).slice(0,4);
  const labelWidth = span>1826 ? 34 : span>365 ? 51 : crossYear ? 74 : 40;
  const intervals = Math.max(1,Math.min(6,Math.floor((right-left)/(labelWidth*1.5+9))));
  let previous = left;
  const marks = Array.from({length:intervals+1},(_,i)=>{
    const day = from+Math.round(span*i/intervals);
    const date = dateOf(day);
    const label = span>1826 ? date.slice(0,4) : span>365 ? date.slice(0,7) : crossYear ? date : date.slice(5).replace('-','/');
    if (i && i<intervals && (x(day)-labelWidth/2<previous+8 || x(day)+labelWidth/2>right-labelWidth-8)) return '';
    previous = x(day) + (i ? labelWidth/2 : labelWidth);
    return '<text x="' + x(day) + '" y="155" text-anchor="' + (!i?'start':i===intervals?'end':'middle') + '">' + label + '</text>';
  }).join('');
  function series(histogram,last) {
    let count = 0;
    const points = [[from,0]];
    for (const d of [...histogram.keys()].sort((a,b)=>a-b)) {
      if (d > points.at(-1)[0]+1) points.push([d-1,count]);
      count += histogram.get(d);
      points.push([d,count]);
    }
    points.push([last,count]);
    return {points:points.map(([d,n])=>x(d)+','+y(n)).join(' '),count};
  }
  const planned = series(plan,until);
  const done = series(actual,now);
  const nowX = x(now);
  svg.innerHTML = '<defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".18"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".015"/></linearGradient></defs>' +
    '<g class="trend-grid">' + grid + marks + '</g>' +
    '<polyline points="' + planned.points + '" class="plan-line"/>' +
    '<polygon fill="url(#area)" points="' + done.points + ' ' + nowX + ',132 ' + left + ',132"/>' +
    '<line class="trend-guide" y1="19" y2="132" visibility="hidden"/>' +
    '<line class="mark-today" x1="' + nowX + '" x2="' + nowX + '" y1="19" y2="132"/><text fill="var(--accent)" x="' + nowX + '" y="12" text-anchor="middle">今天</text>' +
    '<polyline points="' + done.points + '" class="done-line"/><circle cx="' + nowX + '" cy="' + y(done.count) + '" r="4" fill="var(--graph)" stroke="var(--panel)" stroke-width="2"/>';
  return x;
}
function trendDayAt(model,x,position,scale) {
  const {from,until,span,events} = model;
  if (position<=x(from)) return from;
  if (position>=x(until)) return until;
  const raw = from + (position-x(from))*span/(x(until)-x(from));
  const day = Math.round(raw);
  if (span <= (x(until)-x(from))*scale) return day;
  // When several days share a pixel, prefer the nearest recorded day.
  let lo = 0, hi = events.length;
  while (lo<hi) {
    const mid = (lo+hi)>>1;
    if (events[mid]<raw) lo = mid+1;
    else hi = mid;
  }
  const closest = lo===0 || (lo<events.length && events[lo]-raw < raw-events[lo-1]) ? events[lo] : events[lo-1];
  return Math.abs(x(closest)-position)*scale<=4 ? closest : day;
}
function bindTrend(root,model) {
  const svg = root.querySelector('.trend');
  if (!svg) return;
  const detail = root.querySelector('.trend-detail');
  const input = detail.querySelector('input');
  const open = detail.querySelector('[data-action="trend-day"]');
  const output = open.querySelector('span');
  let x, guide, width, displayed;
  let selected = model.now;
  function mark(day) {
    guide.setAttribute('visibility',day===model.now?'hidden':'visible');
    guide.setAttribute('x1',x(day));
    guide.setAttribute('x2',x(day));
  }
  function show(day) {
    displayed = day;
    input.value = dateOf(day);
    open.dataset.day = input.value;
    output.textContent = trendReading(model,day);
    svg.setAttribute('aria-valuenow',day-model.from);
    svg.setAttribute('aria-valuetext',input.value + '，' + output.textContent);
    mark(day);
  }
  function resize() {
    if (!svg.isConnected || width===svg.clientWidth) return;
    width = svg.clientWidth;
    x = drawTrend(svg,model);
    guide = svg.querySelector('.trend-guide');
    if (displayed===undefined) show(selected);
    else mark(displayed);
  }
  resize();
  trendObserver = new ResizeObserver(resize);
  trendObserver.observe(svg);
  function inspect(event) {
    const matrix = svg.getScreenCTM();
    if (!matrix?.a) return;
    const day = trendDayAt(model,x,(event.clientX-matrix.e)/matrix.a,matrix.a);
    if (event.type==='click') selected = day;
    if (displayed!==day) show(day);
  }
  svg.addEventListener('pointermove',event=>{
    if (event.pointerType==='mouse' && document.activeElement!==input && !dialog.open) inspect(event);
  });
  svg.addEventListener('pointerleave',()=>{
    if (document.activeElement!==input) show(selected);
  });
  svg.addEventListener('click',inspect);
  svg.addEventListener('keydown',event=>{
    const {key,shiftKey} = event;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (key==='Enter' || key===' ') {
      event.preventDefault();
      show(selected);
      open.click();
      return;
    }
    const {events,from,until} = model;
    if (key==='Home') selected = from;
    else if (key==='End') selected = until;
    else if (key==='ArrowRight' || key==='ArrowUp') selected = shiftKey ? events.find(day=>day>selected) ?? until : Math.min(selected+1,until);
    else if (key==='ArrowLeft' || key==='ArrowDown') selected = shiftKey ? events.findLast(day=>day<selected) ?? from : Math.max(selected-1,from);
    else return;
    event.preventDefault();
    show(selected);
  });
  input.addEventListener('change',()=>{
    if (!input.value || !input.validity.valid) return;
    selected = dayNumber(input.value);
    show(selected);
  });
  input.addEventListener('blur',()=>show(selected));
  detail.querySelector('button').addEventListener('click',()=>{
    selected = model.now;
    show(selected);
  });
}
function showTrendDay(day) {
  if (!day || !isDate(day)) return;
  const rows = leafTasks(currentProject());
  const planned = rows.filter(t=>t.due===day);
  const future = day>today();
  const done = future ? [] : rows.filter(t=>t.status==='done' && t.completedOn===day);
  const section = (title,tasks,status,message) => '<h3>' + title + (message ? '' : ' · ' + tasks.length) + '</h3>' +
    (tasks.map(t=>'<div class="day-task">' + recordLink('tasks',t) + '<span class="' + (t.status==='done'?'done':isLate(t)?'late':'') + '">' +
      status(t) + '</span></div>').join('') ||
    '<p>' + (message || '没有相关任务。') + '</p>');
  modal(day + ' · 交付明细','<div class="dialog-body deliveries">' +
    section('当日到期',planned,t=>t.status==='done'?'已完成':isLate(t)?'已逾期':'未完成') +
    section('实际完成',done,t=>t.due?'截止 '+t.due:'未设截止',future?'日期未到，暂无完成数据。':'') +
    '<p>只统计末级任务。当天到期并完成的任务会在两组中分别列出。</p></div><div class="dialog-actions">' +
    button('关闭','close','','ghost') + button('添加当天任务','day-task','plus','primary','data-day="' + day + '"') + '</div>');
}
function monthPanel(project) {
  const now = today();
  const date = new Date(now+'T00:00:00Z');
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth()+calendarOffset);
  const first = date.getTime()/DAY;
  const start = first - ((date.getUTCDay()+6)%7);
  const month = date.getUTCMonth()+1;
  const year = date.getUTCFullYear();
  const due = new Map(groupRows(project.tasks.filter(t=>t.due), t=>t.due));
  const monthKey = dateOf(first).slice(0,7);
  const cells = Array.from({length:42},(_,i)=>{
    const day = dateOf(start+i);
    const tasks = due.get(day) || [];
    const done = tasks.filter(t=>t.status==='done').length;
    const count = tasks.length - done;
    const label = [day, day===now && '今天', count && count + ' 项任务待交付' + (day<now?'（已逾期）':''),
      done && done + ' 项已完成', !tasks.length && '查看日程'].filter(Boolean).join(' · ');
    return '<button type="button" title="' + label + ' · Shift + 点击直接新建" aria-label="' + label + '"' +
      (day===now?' aria-current="date"':'') + ' data-action="day" data-day="' + day +
      '" class="cal-day' + (day===now?' today':'') + (day.startsWith(monthKey)?'':' outside') + (count ? ' has-tasks':'') +
      (done?' has-done':'') + (day<now ? ' past':'') + '">' + Number(day.slice(-2)) + '</button>';
  }).join('');
  return '<section class="panel calendar"><div class="month-heading"><div class="help-heading"><h2>' + year + ' 年 ' + month + ' 月</h2>' + helpButton('calendar') + '</div><div>' +
    button('今天','month','','ghost','data-offset="0"') + button('','month','left','ghost','data-offset="-1" aria-label="上个月"') +
    button('','month','chevron-right','ghost','data-offset="1" aria-label="下个月"') + '</div></div><div class="cal-grid">' +
    [...'一二三四五六日'].map(c=>'<small>' + c + '</small>').join('') + cells +
    '</div><div class="cal-key"><span>待交付</span><span class="late">已逾期</span><span class="done">已完成</span></div></section>';
}
function showDay(day) {
  const tasks = currentProject().tasks.filter(t=>t.due===day)
    .sort((a,b)=>Number(a.status==='done')-Number(b.status==='done'));
  const remaining = daysRemaining(day);
  const rows = tasks.map(t=>{
    const done = t.status==='done';
    const late = !done && remaining<0;
    const status = late ? '已逾期 ' + (-remaining) + ' 天' : !done && remaining===0 ? '今天截止' : RECORD_STATUS[t.status][0];
    return '<div class="day-task">' + recordLink('tasks',t) + '<span class="' + (late?'late':done?'done':'') + '">' + status + '</span></div>';
  }).join('');
  modal(day + ' · 截止任务','<div class="dialog-body">' + (rows || empty('当天没有截止任务。')) +
    '</div><div class="dialog-actions">' + cancelButton() + button('添加当天任务','day-task','plus','primary','data-day="' + day + '"' + (rows?'':' autofocus')) + '</div>');
}
function focusList(project) {
  const pending = project.tasks.filter(t=>t.status!=='done').sort(byDue);
  const sets = {all:['全部',pending],today:['今天',pending.filter(t=>t.due===today())],late:['逾期',pending.filter(isLate)]};
  const key = filters.focus || 'all';
  const stats = taskStatsById(project);
  const list = sets[key][1];
  const lines = list.slice(0,7).map(t=>{
    const child = stats.get(t.id);
    const label = roleInfo(t);
    return '<div class="focus-line">' + completionControl('tasks',t,true) +
      '<div class="focus-name">' + (t.milestone ? icon('diamond') : '') + recordLink('tasks',t) +
      (child.total ? '<span title="子任务完成进度">' + icon('sub') + (child.done===child.total ? '待确认' : child.done + '/' + child.total) + '</span>' : '') +
      '</div><span class="phase-text" title="' + esc(label) + '">' + esc(label) + '</span>' +
      '<time class="' + (isLate(t) ? 'late' : t.due === today() ? 'now' : '') + '" title="' + esc(t.due) + '">' + (t.due && daysRemaining(t.due)>1 ? dateLabel(t.due) : dueText(t.due)) + '</time>' +
      '<button class="quick-note" data-action="progress" data-id="' + esc(t.id) + '" title="记进度 · 已记 ' + t.progressLog.length + ' 点" aria-label="记进度 · ' + esc(t.title) + '">' + icon('plus') + '</button></div>';
  }).join('');
  return '<section class="panel focus-panel"><div class="focus-top"><div class="help-heading"><h2>待办任务 <small>' + pending.length + '</small></h2>' + helpButton('focus') + '</div><div class="tabs">' +
    Object.entries(sets).map(([id,[title,rows]])=>'<button data-action="focus" data-key="' + id + '" aria-pressed="' + (key===id) + '">' + title + (id!=='all' ? ' ' + rows.length : '') + '</button>').join('') +
    '</div></div>' + (lines || empty(pending.length?'这里没有待办任务。':project.tasks.length?'所有任务已完成。':'还没有任务。')) +
    '<footer>' + button('添加任务','record','plus','ghost','data-kind="tasks"') + button('任务清单','goto','arrow','ghost','data-view="tasks"') + '</footer></section>';
}
function projectProgress(project,rows=leafTasks(project)) {
  const {total,done,percent} = progressTotals(rows);
  const ready = total>0 && done===total;
  const waiting = ready ? project.tasks.filter(t=>t.status!=='done').length : 0;
  const status = waiting ? waiting + ' 项母任务待确认' : ready ? '已完成' : project.due ? dueText(project.due) : '';
  return {total,done,percent,status,ready};
}
function overview(project,alerts,trend=trendModel(project,leafTasks(project))) {
  const {total,done,percent,status} = projectProgress(project,trend.rows);
  const points = project.tasks.reduce((n,t)=>n+t.progressLog.length,0);
  const heading = '<div class="page-head project-head"><div><div class="heading-title"><h1>' + esc(project.name) + '</h1>' + helpButton('overview') +
    button('','edit-project','edit','ghost','aria-label="编辑项目" title="编辑项目"') + '</div>' +
    (project.description?'<p title="' + esc(project.description) + '">' + esc(project.description) + '</p>':'') + '</div><div class="page-actions">' +
    button('AI 规划','planner','ai','','data-mode="tasks"') + button('新建任务','record','plus','primary','data-kind="tasks"') + '</div></div>';
  const summary = '<section class="panel project-progress"><div class="summary-head"><div class="help-heading"><h2>项目进度</h2>' + helpButton('progress') + '</div><button class="project-deadline" data-action="edit-project">' +
    icon('calendar') + (project.due ? esc(project.due.replaceAll('-','/')) + ' 截止' : '设置截止日期') + (status ? '<b class="' + (status.startsWith('逾期')?'late':'') + '">' + status + '</b>' : '') + '</button></div>' +
    '<div class="stats-line"><strong>' + percent + '<small>%</small></strong><div class="totals" title="只计算没有下级的任务，避免重复计数">' + (project.tasks.length>total ? '末级任务完成' : '已完成') + ' <b>' + done + ' / ' + total + '</b> 项</div>' +
    '<button class="totals journal-open" data-action="journal" aria-haspopup="dialog" title="查看项目进度记录">进度点 <b>' + points + '</b>' + icon('chevron-right') + '</button>' +
    button('进度树','goto','tree','ghost','data-view="tree"') + '</div>' + meter(percent) +
    (total ? chartFor(trend) :
      '<div class="start-here"><h3>先安排第一项任务</h3><p>也可以从「' + (ROLES[project.role]?.template || ROLES.general.template) + '」模板开始。</p>' + button('使用模板','use-template','list') + '</div>') + '</section>';
  const summaryLinks = ['requirements','defects'].map(kind=>{
    const items = project[kind];
    return '<div class="related-row"><button class="related-link" data-action="drill" data-kind="' + kind + '" data-filter="todo">' + icon(KINDS[kind].icon) + '未完成' + KINDS[kind].single + '<b>' + items.filter(t=>t.status!=='done').length + '</b>' + icon('chevron-right') + '</button>' + helpButton(kind) + '</div>';
  }).join('');
  const hosting = typeof AgentHosting!=='undefined' && AgentClient.hub ? AgentHosting.overview() : '';
  return heading + hosting + '<div class="overview-grid">' + summary + monthPanel(project) + focusList(project) +
    '<div class="side-stack">' + rolePreview(project) + '<section class="panel related">' + summaryLinks +
    '<div class="related-row"><button class="related-link" data-action="alerts">' + icon('bell') + '风险提醒<b>' + alerts.length + '</b>' + icon('chevron-right') + '</button>' + helpButton('alerts') + '</div></section></div></div>';
}

function option(value, label, current) {
  return '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(label) + '</option>';
}
function choices(values, current) {
  return Object.entries(values).map(([key, [label]]) => option(key,label,current)).join('');
}
function matchesStatus(kind, item, status) {
  if (!status) return true;
  if (status==='late') return !!isLate(item);
  return item.status === status;
}
function statusButtons(items,kind,options) {
  const current = filters.status || '';
  return options.map(([key,label])=>{
    const count = key ? items.filter(item=>matchesStatus(kind,item,key)).length : items.length;
    return '<button type="button" data-action="status-filter" data-filter="' + key + '" aria-pressed="' + (key===current) +
      '" class="' + (key===current?'selected':'') + '">' + label + '<strong>' + count + '</strong></button>';
  }).join('');
}
function recordMatch(kind,item,term) {
  const number = recordNumber(kind,item).toLowerCase(), title = item.title.toLocaleLowerCase();
  if (number===term || title===term) return {rank:0};
  if (number.includes(term) || title.includes(term)) return {rank:1};
  const context = [item.version,item.phase,item.subject,item.studyType,item.drawing,item.revision,item.review,
    item.moduleName,item.branch,item.start,item.due,item.description].find(s=>typeof s==='string' && s.toLocaleLowerCase().includes(term));
  if (context) return {rank:2,context};
  if (kind==='tasks') {
    const entry = item.progressLog.findLast(e=>e.note.toLocaleLowerCase().includes(term));
    if (entry) return {rank:3,context:entry.note};
  }
  return null;
}
function matchesSearch(kind, item, query) {
  const term = query?.trim().toLocaleLowerCase();
  return !term || !!recordMatch(kind,item,term);
}
function filteredRecords(project, kind) {
  return project[kind].filter(item => matchesStatus(kind,item,filters.status) &&
    (!filters.taskFilter || (filters.taskFilter === 'late' ? isLate(item) : filters.taskFilter === 'parent' ? !item.parent : filters.taskFilter === 'child' ? !!item.parent : item.milestone)) &&
    (!filters.classification || item.priority === filters.classification || item.severity === filters.classification) &&
    matchesSearch(kind,item,filters.query)).sort((a,b) => {
      if (filters.order === 'date') return (a.due || '9999').localeCompare(b.due || '9999') || b.number - a.number;
      if (filters.order === 'priority') {
        const rank = Object.keys(kind === 'defects' ? SEVERITIES : PRIORITIES);
        return rank.indexOf(a.priority || a.severity) - rank.indexOf(b.priority || b.severity) || b.number - a.number;
      }
      if (!filters.order && kind==='tasks') return Number(a.status==='done') - Number(b.status==='done') || byDue(a,b);
      return b.number - a.number;
    });
}
function listModel(project, kind) {
  const matches = filteredRecords(project,kind);
  const count = matches.length + ' 条记录';
  if (kind !== 'tasks' || filters.layout !== 'nested') return {rows:matches, count};

  // Group the sorted matches only. A missing or filtered parent starts a new branch.
  const children = new Map(matches.map(t => [t.id, []]));
  const roots = [];
  for (const task of matches) (children.get(task.parent) || roots).push(task);
  const searching = !!(filters.query?.trim() || filters.status || filters.taskFilter || filters.classification);
  const rows = [];
  const levels = new Map();
  const stack = roots.reverse().map(task => [task,0]);
  while (stack.length) {
    const [task,depth] = stack.pop();
    const branch = children.get(task.id);
    const collapsible = !searching && branch.length > 0;
    const folded = collapsible && filters.folded?.has(task.id);
    levels.set(task.id,{depth,collapsible,folded});
    rows.push(task);
    if (!folded) {
      for (let i = branch.length - 1; i >= 0; i--) stack.push([branch[i],depth+1]);
    }
  }
  const hidden = matches.length - rows.length;
  return {rows,levels,count:count + (hidden ? ' · 已收起 ' + hidden + ' 条' : searching ? ' · 筛选时自动展开' : '')};
}
function listTable(project, kind, model = listModel(project,kind)) {
  const {rows,levels} = model;
  if (!rows.length) {
    return empty(project[kind].length ? '没有符合条件的记录。' : '当前项目还没有' + KINDS[kind].single + '。',
      project[kind].length ? button('清除筛选','clear-filters') : button('新建' + KINDS[kind].single,'record','plus','primary','data-kind="' + kind + '"'));
  }
  const isTask = kind === 'tasks';
  const isDefect = kind === 'defects';
  const headers = ['编号', KINDS[kind].single, isDefect ? '严重程度' : '优先级', '状态', '截止日期',
    ...(isTask ? ['进度点', {student:'科目 / 类型',cad:'图号 / 版次',code:'模块 / 分支',general:'阶段'}[activeRole()]] : isDefect ? ['关联任务'] : ['目标版本','关联任务']), '操作'];
  const stats = isTask ? taskStatsById(project) : null;
  const tasks = new Map(project.tasks.map(t => [t.id,t]));
  const now = today();
  const records = rows.map(item => {
    const task = tasks.get(item.task);
    const parent = tasks.get(item.parent);
    const sub = stats?.get(item.id);
    const level = levels?.get(item.id);
    const toggle = level?.collapsible ? button('','fold-task',level.folded ? 'chevron-right' : 'chevron','ghost task-fold',
      'data-id="' + esc(item.id) + '" aria-expanded="' + !level.folded + '" aria-label="' +
      (level.folded ? '展开' : '收起') + '子任务 · ' + esc(item.title) + '"') : '';
    const classBadge = isDefect ? SEVERITIES[item.severity] : PRIORITIES[item.priority];
    const dueToday = item.due===now && item.status!=='done';
    const late = item.due && item.due<now && item.status!=='done';
    const date = dueToday ? '今天' : item.due && item.due.slice(0,4)!==now.slice(0,4) ? item.due.replaceAll('-','/') : dateLabel(item.due);
    const role = isTask && roleInfo(item);
    return '<tr data-status="' + item.status + '"><td class="number-cell">' + recordNumber(kind,item) + '</td><td class="name-cell title-cell">' +
      (level ? '<div class="task-level" style="--indent:' + Math.min(level.depth,6)*14 + 'px">' + toggle + '<div>' : '') +
      (parent && !level ? '<span class="child-mark" title="父任务：' + esc(parent.title) + '">↳</span>' : '') +
      (item.milestone ? '<span class="child-mark" title="里程碑">◆</span>' : '') + recordLink(kind,item) +
      (isTask && typeof AgentSpace!=='undefined' ? AgentSpace.link(item) : '') +
      (parent && (!level?.depth || level.depth > 6) ? '<small class="belongs">属于 ' + esc(parent.title) + '</small>' : '') +
      (sub?.total ? '<small class="sub-progress">' + meter(sub.percent) + sub.done + ' / ' + sub.total + (sub.done===sub.total && item.status!=='done'?' · 待确认':' 子任务') + '</small>' : '') +
      (level ? '</div></div>' : '') +
      '</td><td class="rank-cell">' + badge(classBadge) + '</td><td class="state-cell">' + completionControl(kind,item) +
      '</td><td class="date-cell due-cell' + (late ? ' late' : dueToday ? ' due-now' : '') + '">' +
      (item.due ? '<time datetime="' + item.due + '" title="' + item.due + (late ? ' · 已逾期' : '') + '">' + date + '</time>' : '—') + '</td>' +
      (isTask ? '<td class="points-cell"><span class="progress-controls"><strong>' + item.progressLog.length + '</strong>' + progressButton(item) +
        '</span></td><td class="role-cell muted' + (role ? '' : ' blank-cell') + '">' + esc(role || '—') + '</td>' :
        (!isDefect ? '<td class="version-cell' + (item.version?'':' blank-cell') + '">' + esc(item.version || '—') + '</td>' : '') +
        '<td class="name-cell linked-cell' + (task ? '' : ' blank-cell') + '">' + (task ? recordLink('tasks',task) : '<span class="muted">—</span>') + '</td>') +
      '<td class="actions-cell"><div class="row-tools">' + (isTask ? button('','add-subtask','sub','ghost','data-id="' + esc(item.id) + '" title="添加子任务" aria-label="添加子任务 · ' + esc(item.title) + '"') : '') + button('','record','edit','ghost','data-kind="' + kind + '" data-id="' + esc(item.id) + '" aria-label="编辑 ' + esc(item.title) + '"') + '</div></td></tr>';
  }).join('');
  return '<div class="table-wrap"><table class="record-table"><thead><tr>' + headers.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>' + records + '</tbody></table></div>';
}
function recordsView(project, kind) {
  const model = listModel(project,kind);
  const config = KINDS[kind];
  const descriptions = {
    tasks: '点击状态勾选完成，逐条记录任务进度。',
    requirements: '记录需求和目标版本，点击状态勾选完成。',
    defects: '按严重程度跟踪缺陷，点击状态勾选完成。'
  };
  const extraCount = [filters.taskFilter,filters.classification,filters.order,filters.layout].filter(Boolean).length;
  const stats = statusButtons(project[kind],kind,[['','全部'],...Object.entries(config.statuses).map(([key,[label]])=>[key,label])]);
  return pageHeader(VIEWS[kind][0], descriptions[kind], (kind === 'tasks' ? button('AI 规划','planner','ai','','data-mode="tasks"') : '') + button('新建' + config.single,'record','plus','primary','data-kind="' + kind + '"')) +
    '<div class="list-summary" role="group" aria-label="状态筛选">' + stats + '</div><section class="panel record-panel" data-kind="' + kind + '"><div class="tools-row">' +
    '<input type="search" id="record-search" aria-label="筛选' + config.single + '" placeholder="搜索名称、编号或说明" value="' + esc(filters.query || '') + '">' +
    button('筛选' + (extraCount?' · '+extraCount:''),'list-options','sliders','filters-trigger','aria-controls="record-options" aria-expanded="' + !!filters.expanded + '"') +
    '<div id="record-options">' +
    (kind === 'tasks' ? '<select data-change="taskFilter" aria-label="任务筛选">' + option('','全部任务',filters.taskFilter || '') +
      option('parent','仅母任务',filters.taskFilter) + option('child','仅子任务',filters.taskFilter) + option('late','已逾期',filters.taskFilter) + option('milestone','里程碑',filters.taskFilter) + '</select>' : '') +
    '<select data-change="classification" aria-label="' + (kind === 'defects' ? '严重程度' : '优先级') + '筛选">' +
    option('','全部' + (kind === 'defects' ? '严重程度' : '优先级'),filters.classification || '') + choices(kind === 'defects' ? SEVERITIES : PRIORITIES, filters.classification) +
    '</select><select data-change="order" aria-label="排序方式">' + (kind==='tasks'?option('','待办优先',filters.order || '') + option('recent','最新编号',filters.order):option('','最新编号',filters.order || '')) + option('date','截止日期优先',filters.order) +
    option('priority',kind === 'defects' ? '严重程度优先' : '优先级优先',filters.order) + '</select>' +
    (kind === 'tasks' ? '<select data-change="layout" aria-label="任务显示方式">' + option('','平铺列表',filters.layout || '') +
      option('nested','按层级',filters.layout) + '</select>' : '') +
    (model.rows.length && (filters.classification || filters.taskFilter) ? button('清除筛选','clear-filters','','ghost') : '') +
    '</div><span class="tool-count' + (extraCount?' filtered':'') + '" id="records-count" role="status">' + model.count + '</span></div><div id="records-results">' + listTable(project,kind,model) + '</div></section>';
}
function refreshList() {
  const project = currentProject();
  const model = listModel(project,view);
  $('#records-count').textContent = model.count;
  $('#records-results').innerHTML = listTable(project,view,model);
  hydrate($('#records-results'));
}

function positionTimeline(taskId) {
  const box = $('.gantt-scroll');
  if (!box) return;
  const chart = box.querySelector('.gantt');
  const label = chart.querySelector('.gantt-label').offsetWidth;
  const available = box.clientWidth - label;
  const column = chart.querySelector('.gantt-tick.anchored');
  const center = column.offsetLeft - label + column.offsetWidth / 2;
  const bar = taskId && [...box.querySelectorAll('.gantt-bar')].find(el=>el.dataset.id===taskId);
  if (bar) {
    bar.focus({preventScroll:true});
    box.scrollTop = bar.closest('.gantt-row').offsetTop - box.clientHeight/2;
    bar.closest('.gantt-row').classList.add('located');
  }
  // Allow for the sticky label when revealing a date on a small screen.
  box.scrollLeft = center < available - column.offsetWidth/2 && !taskId ? 0 : Math.max(0,center - available/2);
}

function gotoTimelineDate(day, taskId = '') {
  if (!day || !isDate(day)) return;
  ganttOffset = dayNumber(day) - dayNumber(today());
  render();
  if (taskId) positionTimeline(taskId);
}

function shiftTimeline(direction) {
  const {min,max,anchor,base,step} = timelineRange(scale,ganttOffset);
  ganttOffset = direction ? Math.max(min,Math.min(max,anchor + direction*step)) - base : 0;
  render();
  const key = direction<0?'prev':direction>0?'next':'today';
  $('[data-action="gantt-'+key+'"]')?.focus({preventScroll:true});
}

function findTimelineTask(id) {
  const task = currentProject().tasks.find(t=>t.id===id);
  if (!task) return;
  if (!task.start || !task.due) return showRecord('tasks',task.id);
  const anchor = dateOf(timelineRange(scale,ganttOffset).anchor);
  dialog.close();
  gotoTimelineDate(anchor < task.start ? task.start : anchor > task.due ? task.due : anchor,task.id);
}

function showTimelinePicker(unscheduled = false) {
  const rows = currentProject().tasks.filter(t=>!unscheduled || !t.start || !t.due)
    .sort((a,b)=>Number(a.status==='done')-Number(b.status==='done') || byDue(a,b));
  modal(unscheduled ? '待排期任务' : '定位任务','<div class="dialog-body">' +
    '<input type="search" id="timeline-query" aria-label="搜索任务" placeholder="搜索任务名称或编号" autofocus>' +
    '<div id="timeline-results" class="search-results" aria-live="polite"></div></div>');
  const query = $('#timeline-query'), list = $('#timeline-results');
  function update() {
    const matches = rows.filter(t=>matchesSearch('tasks',t,query.value));
    list.innerHTML = matches.map(t=>{
      const complete = t.start && t.due;
      const dates = complete ? t.start + ' 至 ' + t.due : t.start ? t.start + ' 开始 · 缺截止日' : t.due ? t.due + ' 截止 · 缺开始日' : '尚未排期';
      return '<button type="button" class="project-card" data-action="timeline-locate" data-id="' + esc(t.id) + '">' +
        '<span class="project-card-mark">' + icon(complete ? 'calendar' : 'edit') + '</span><span><strong>' + esc(t.title) +
        '</strong><small>' + recordNumber('tasks',t) + ' · ' + esc(dates) + (t.status==='done' ? ' · 已完成':'') +
        '</small></span>' + icon('chevron-right') + '</button>';
    }).join('') || empty('没有匹配的任务。');
    list.scrollTop = 0;
    hydrate(list);
  }
  query.addEventListener('input',update);
  query.addEventListener('keydown',event=>{
    if (event.isComposing || event.key!=='Enter') return;
    event.preventDefault();
    list.querySelector('button')?.click();
  });
  update();
}

function ganttView(project) {
  const {unit,tick,columns,base,anchor,start,end,min,max} = timelineRange(scale,ganttOffset);
  const px = tick / unit;
  const width = tick * columns;
  const scheduled = project.tasks.filter(t => t.start && t.due);
  const missing = project.tasks.length - scheduled.length;
  const rows = scheduled.filter(t => dayNumber(t.start) < end && dayNumber(t.due) >= start)
    .sort((a,b) => a.start.localeCompare(b.start) || a.number - b.number);
  const dates = Array.from({length:columns}, (_,i) => start + i * unit);
  const header = '<div class="gantt-header"><div class="gantt-label">任务 / 里程碑</div>' + dates.map(day => {
    const current = base >= day && base < day + unit;
    const focused = anchor >= day && anchor < day + unit;
    const weekday = new Date(day * DAY).getUTCDay();
    const date = dateOf(day).slice(5).replace('-','/');
    const sub = unit===7 ? '至 ' + dateOf(day+6).slice(5).replace('-','/') : '周'+'日一二三四五六'[weekday];
    return '<div class="gantt-tick' + (current ? ' current' : '') + (focused ? ' anchored' : '') +
      '" title="' + dateOf(day) + '"' + (current?' aria-current="date"':'') + '>' + date + '<small>' + sub + '</small></div>';
  }).join('') + '</div>';
  const left = task => (Math.max(dayNumber(task.start),start) - start) * px + 2;
  const right = task => (Math.min(dayNumber(task.due) + 1,end) - start) * px - 2;
  const ganttStats = taskStatsById(project);
  const chartRows = rows.map(task => {
    const stats = ganttStats.get(task.id);
    const points = task.progressLog.length;
    const days = dayNumber(task.due) - dayNumber(task.start) + 1;
    const visibleWidth = Math.max(3,right(task) - left(task));
    const summary = stats.total ? stats.percent + '%' : task.status==='done' ? '已完成' : days + ' 天';
    const caption = visibleWidth < 35 ? '' : visibleWidth < 56 && task.status==='done' && !stats.total ? '✓' :
      summary + (points && visibleWidth>=108 ? ' · ' + points + ' 点' : '');
    const label = (task.milestone ? '里程碑 · ' : '') + task.title + '，' + task.start + ' 至 ' + task.due + '，' +
      days + ' 天，' + RECORD_STATUS[task.status][0] + (stats.total ? '，子任务完成 ' + stats.done + '/' + stats.total : '') + '，' + points + ' 个进度点';
    const tone = isLate(task) ? 'rose' : RECORD_STATUS[task.status][1];
    return '<div class="gantt-row"><div class="gantt-label">' + completionControl('tasks',task,true) + (task.milestone ? icon('diamond') : '') + recordLink('tasks',task) +
      '<button type="button" class="icon-button gantt-progress" data-action="progress" data-id="' + esc(task.id) +
      '" aria-label="记进度 · ' + esc(task.title) + '" title="记进度">' + icon('plus') + '</button>' +
      '</div><div class="gantt-track"><button class="gantt-bar tone-' + tone + (task.milestone ? ' milestone' : '') + '" data-action="record" data-kind="tasks" data-id="' + esc(task.id) +
      '" aria-label="' + esc(label) + '" title="' + esc(label) + '" style="left:' + (task.milestone ? Math.min(width - 18,left(task) + 3) : left(task)) +
      'px;width:' + visibleWidth + 'px;--completed:' + stats.percent + '%">' + (task.milestone ? '' : caption) + '</button></div></div>';
  }).join('');
  const rowIndex = new Map(rows.map((task,index)=>[task.id,index]));
  const dependencies = rows.map((task,i) => {
    const previous = rowIndex.get(task.dependency);
    if (previous === undefined) return '';
    const from = right(rows[previous]);
    const to = left(task);
    const bend = Math.max(5,Math.min(width - 5,from + 12));
    return '<path class="dependency-line" d="M' + from + ',' + (previous * 41 + 20) + 'H' + bend + 'V' + (i * 41 + 20) + 'H' + to + '" marker-end="url(#dependency-tip)"/>';
  }).join('');
  const now = (base - start + .5) * px;
  const line = now > 0 && now < width ? '<line class="today-line" x1="' + now + '" x2="' + now + '" y1="0" y2="' + rows.length * 41 + '"/>' : '';
  let nearest = null;
  if (!rows.length) for (const task of scheduled) {
    const day = dayNumber(task.due)<start ? dayNumber(task.due) : dayNumber(task.start);
    if (!nearest || Math.abs(day-anchor)<Math.abs(nearest.day-anchor)) nearest = {id:task.id,day};
  }
  const chart = rows.length ? '<div class="gantt-scroll"><div class="gantt" style="--tick:' + tick + 'px;--track:' + width + 'px" data-px="' + px +
    '">' + header + chartRows + '<svg class="gantt-lines" width="' + width + '" height="' + rows.length * 41 +
    '" aria-hidden="true"><defs><marker id="dependency-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10z" fill="var(--connector)"/></marker></defs>' +
    dependencies + line + '</svg></div></div>' : nearest ?
    empty('这一段没有安排任务。',button('前往最近的排期 · ' + dateOf(nearest.day),'timeline-locate','calendar','','data-id="' + esc(nearest.id) + '"')) :
    empty(missing ? '任务补齐开始和截止日期后，会显示在这里。' : '还没有任务。',missing ?
      button('补全排期','timeline-unscheduled','calendar') : button('新建任务','record','plus','','data-kind="tasks"'));
  return pageHeader(VIEWS.gantt[0],'拖动横条调整日期，点击任务查看详情。',button('新建任务','record','plus','primary','data-kind="tasks"')) +
    '<section class="panel timeline"><div class="tools-row timeline-tools"><div class="timeline-nav"><select data-change="scale" aria-label="时间粒度">' +
    option('day','按天',scale) + option('week','按周',scale) + '</select>' +
    button('','gantt-prev','left','','aria-label="上一段" title="上一段"' + (start===min?' disabled':'')) + button('今天','gantt-today') +
    button('','gantt-next','chevron-right','','aria-label="下一段" title="下一段"' + (end>max?' disabled':'')) + '</div>' +
    '<form id="timeline-go"><input type="date" name="anchor" aria-label="定位日期" value="' + dateOf(anchor) +
    '" min="0001-01-01" max="9999-12-31" required><button type="submit" class="button">前往</button></form>' +
    '<div class="timeline-locate">' + (missing ? button('待排期 ' + missing,'timeline-unscheduled','calendar','ghost') : '') +
    button('定位任务','timeline-picker','search','ghost',project.tasks.length ? '' : 'disabled') + '</div></div>' +
    '<div class="gantt-note" role="status"><span>' + dateOf(start) + ' 至 ' + dateOf(end - 1) + '</span><span>本段 ' + rows.length + ' 项</span></div>' + chart + '</section>';
}

// Compare the current values with the initial form, including unnamed child checkboxes.
// Only ordinary local editors participate. Credentials never enter this snapshot.
const localEditors = '#record-form,#project-form,#progress-form';
const discardEdits = $('#discard-edits');
const baselines = new WeakMap();
let dialogOrigin;
function editorValues(form) {
  return JSON.stringify([...form.querySelectorAll('input,textarea,select')].map(el=>
    el.type==='checkbox' ? el.checked : el.validity.badInput ? null : el.value));
}
function hasEdits() {
  if (!dialog.open) return false;
  const editor = dialog.querySelector('form');
  if (!editor) return false;
  if (editor.dataset.edited==='true') return true;
  if (editor.id==='planner-preview') return true;
  if (editor.id==='planner-form') return editor.hasAttribute('data-draft') || !!editor.elements.goal.value.trim();
  return baselines.has(editor) && baselines.get(editor)!==editorValues(editor);
}
function leaveEditor(next) {
  if (dialog.querySelector('form[data-creating]')) return;
  if (!hasEdits()) return next();
  if (discardEdits.open) return;
  const editor = dialog.querySelector('form');
  const planning = editor.matches('#planner-form,#planner-preview');
  $('#discard-title').textContent = planning ? '放弃本次规划？' : '放弃未保存的修改？';
  $('#discard-message').textContent = pendingSync
    ? '另一个窗口已更新项目。请先复制要保留的内容，放弃后会同步最新数据。'
    : planning ? '退出会清除本次规划的目标和草稿。再次生成需要重新请求接口。'
    : '放弃后，本次填写的内容将丢失。';
  discardEdits.querySelector('[data-discard]').onclick = () => {
    discardEdits.close();
    if (editor.isConnected && dialog.open) next();
  };
  discardEdits.showModal();
}
$('#discard-edits [data-keep-editing]').onclick = () => discardEdits.close();
discardEdits.addEventListener('close',()=>{
  if (!discardEdits.open) discardEdits.querySelector('[data-discard]').onclick = null;
});
dialog.addEventListener('cancel',event=>{
  if (dialog.querySelector('form[data-creating]')) return event.preventDefault();
  if (hasEdits()) {
    event.preventDefault();
    leaveEditor(()=>dialog.close());
  }
});
window.addEventListener('beforeunload', event=>{
  if (!hasEdits()) return;
  event.preventDefault();
  event.returnValue = true;
});
function restoreEditorFocus() {
  const origin = dialogOrigin;
  dialogOrigin = null;
  if (!origin || document.activeElement !== document.body) return;
  if (origin.isConnected) return origin.focus({preventScroll:true});
  const {action,id,kind} = origin.dataset;
  const match = [...content.querySelectorAll('[data-action]')].find(el=>
    el.dataset.action === action && el.dataset.id === id && el.dataset.kind === kind && el.getClientRects().length);
  (match || content).focus({preventScroll:true});
}
function modal(title, body) {
  if (!dialog.open) dialogOrigin = document.activeElement.closest('[data-action]');
  dialog.innerHTML = '<div class="dialog-head"><h2 id="dialog-title">' + esc(title) + '</h2><button class="icon-button" data-action="close" aria-label="关闭">' +
    icon('close') + '</button></div>' + (typeof body==='string' ? body : '');
  if (typeof body!=='string') dialog.append(body);
  const guide = editorGuide(title);
  if (guide) $('#dialog-title').insertAdjacentHTML('afterend',helpButton(guide));
  const editor = dialog.querySelector(localEditors);
  if(typeof ProjectStudio!=='undefined')ProjectStudio.populate(dialog.querySelector('select[name="studioTeam"]')?.form);
  if (editor && !baselines.has(editor)) baselines.set(editor,editorValues(editor));
  if (pendingSync) showSyncWarning();
  const saveButton = editor?.querySelector('button[type=submit]');
  if (saveButton) {
    saveButton.title = '保存 · Ctrl + Enter';
    saveButton.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
  }
  hydrate(dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  (dialog.querySelector('[autofocus]') || dialog.querySelector('.dialog-body button') || dialog.querySelector('.dialog-head [data-action="close"]'))?.focus();
}
function field(label, input, wide = false) {
  return '<label class="field' + (wide ? ' full' : '') + '"><span>' + esc(label) + '</span>' + input + '</label>';
}
function input(name, value, attrs = '', type = 'text') {
  return '<input type="' + type + '" name="' + name + '" value="' + esc(value) + '" ' + attrs + '>';
}
function select(name, opts) {
  return '<select name="' + name + '">' + opts + '</select>';
}
function textarea(name, value, placeholder, attrs = '') {
  return '<textarea name="' + name + '" maxlength="6000" placeholder="' + esc(placeholder) + '" ' + attrs + '>' + esc(value) + '</textarea>';
}
function formBody(id, fields, footer, attrs = '') {
  return '<form id="' + id + '" ' + attrs + '><div class="dialog-body"><div class="form-grid">' + fields +
    '</div><p class="form-error" role="alert" hidden></p></div><div class="dialog-actions">' + footer + '</div></form>';
}
const cancelButton = () => button('取消','close','','ghost');
const submitButton = label => '<button class="button primary" type="submit">' + label + '</button>';
function formError(form, message) {
  const error = form.querySelector('.form-error');
  error.hidden = false;
  error.textContent = pendingSync ? syncNotice : message;
  error.scrollIntoView({block:'nearest'});
}
function taskOptions(current, excluded = '') {
  return option('', '请选择', current || '') + currentProject().tasks.filter(t => t.id !== excluded).map(t =>
    option(t.id,recordNumber('tasks',t) + ' · ' + t.title,current)).join('');
}
const progressDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false
});
const progressClock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function journalRows(project) {
  const rows = [];
  for (const task of project.tasks) {
    const number = recordNumber('tasks',task);
    for (const {note,recordedAt} of task.progressLog) {
      const instant = new Date(recordedAt);
      rows.push({task,number,note,recordedAt,instant,day:shanghaiCalendar.format(instant)});
    }
  }
  return rows.sort((a,b)=>b.instant - a.instant);
}
function journalText(project,rows) {
  const lines = [project.name + ' · ' + rows.length + ' 条进度记录'];
  let day;
  for (const row of rows) {
    if (day!==row.day) {
      day = row.day;
      lines.push('',day);
    }
    lines.push(progressClock.format(row.instant) + '  ' + row.number + '  ' + row.task.title,
      '  ' + row.note.replaceAll('\n','\n  '));
  }
  return lines.join('\n');
}
function showJournal() {
  const project = currentProject();
  const all = journalRows(project);
  if (!all.length) {
    modal('项目进度记录','<div class="dialog-body">' + empty('暂无记录。点任务旁的「记进度」写下第一条进展。',
      button('查看任务清单','journal-tasks','tasks')) + '</div>');
    return;
  }
  const base = today();
  const monday = shift(base,-((new Date(dayNumber(base)*DAY).getUTCDay()+6)%7));
  const starts = {today:base,week:monday,month:shift(base,-29)};
  modal('项目进度记录','<div class="dialog-body journal-body">' +
    '<div class="journal-filters"><input type="search" autofocus placeholder="查任务或进度内容" aria-label="查找进度记录">' +
    '<select aria-label="记录时间">' + option('all','全部时间') + option('today','今天') + option('week','本周') + option('month','近 30 天') + '</select></div>' +
    '<div class="journal-results" aria-label="进度记录" role="region" tabindex="0"></div>' +
    '<textarea class="journal-copy-text" aria-label="选中后复制记录" readonly hidden></textarea></div>' +
    '<div class="dialog-actions journal-actions"><span role="status"></span><div>' +
    '<button class="icon-button" type="button" data-step="-1" aria-label="上一页">' + icon('left') + '</button>' +
    '<button class="icon-button" type="button" data-step="1" aria-label="下一页">' + icon('chevron-right') + '</button></div>' +
    '<button class="button" type="button" data-copy>复制记录</button></div>');
  const query = $('.journal-filters input'), period = $('.journal-filters select');
  const list = $('.journal-results'), footer = $('.journal-actions'), fallback = $('.journal-copy-text');
  const status = footer.querySelector('[role=status]'), copy = footer.querySelector('[data-copy]');
  const pageSize = 24;
  let rows, page;
  function paint() {
    const pages = Math.ceil(rows.length/pageSize);
    let day;
    fallback.hidden = true;
    fallback.value = '';
    list.innerHTML = rows.slice(page*pageSize,(page+1)*pageSize).map(row=>{
      const heading = day===row.day ? '' : '<h3>' + (row.day===base?'今天 · ':'') + esc(row.day) + '</h3>';
      day = row.day;
      return heading + '<article class="journal-row"><time datetime="' + esc(row.recordedAt) + '">' +
        progressClock.format(row.instant) + '</time><div><small>' + row.number + '</small>' + recordLink('tasks',row.task) +
        '<p>' + esc(row.note) + '</p></div><button class="quick-note" data-action="progress" data-id="' + esc(row.task.id) +
        '" aria-label="记进度 · ' + esc(row.task.title) + '" title="记进度">' + icon('plus') + '</button></article>';
    }).join('') || empty('没有符合条件的记录。');
    hydrate(list);
    list.scrollTop = 0;
    status.textContent = rows.length + ' 条' + (pages>1 ? ' · ' + (page+1) + '/' + pages + ' 页' : '');
    footer.querySelector('div').hidden = pages<=1;
    footer.querySelector('[data-step="-1"]').disabled = page===0;
    footer.querySelector('[data-step="1"]').disabled = page+1>=pages;
    copy.disabled = rows.length===0;
  }
  function filter() {
    const term = query.value.trim().toLocaleLowerCase();
    const start = starts[period.value];
    rows = all.filter(row=>(!start || (row.day>=start && row.day<=base)) &&
      (!term || [row.number,row.task.title,row.note].some(s=>s.toLocaleLowerCase().includes(term))));
    page = 0;
    paint();
  }
  query.oninput = period.onchange = filter;
  for (const step of footer.querySelectorAll('[data-step]')) step.onclick = () => {
    page += Number(step.dataset.step);
    paint();
    list.focus({preventScroll:true});
  };
  copy.onclick = async()=>{
    const selected = rows;
    const text = journalText(project,selected);
    try {
      await navigator.clipboard.writeText(text);
      if (rows===selected) status.textContent = '已复制 ' + rows.length + ' 条';
    } catch {
      if (rows!==selected || !fallback.isConnected) return;
      status.textContent = '请按 Ctrl + C 复制';
      fallback.hidden = false;
      fallback.value = text;
      fallback.focus();
      fallback.select();
    }
  };
  filter();
}
function progressHistoryRows(task,end) {
  const start = Math.max(0,end-24);
  const rows = task.progressLog.slice(start,end).reverse().map(({note,recordedAt}) =>
    '<li><time datetime="' + esc(recordedAt) + '">' + progressDate.format(new Date(recordedAt)) +
    '</time><p>' + esc(note) + '</p></li>');
  if (start) rows.push('<li class="progress-earlier">' +
    button('查看更早记录 · 余 ' + start + ' 条','earlier-progress','','ghost','data-id="' + esc(task.id) + '" data-end="' + start + '"') + '</li>');
  return rows.join('');
}
function progressHistory(task) {
  if (!task.progressLog.length) return '<p class="progress-empty">还没有进度记录。</p>';
  return '<ul class="progress-history">' + progressHistoryRows(task,task.progressLog.length) + '</ul>';
}
function earlierProgress({id,end}) {
  const task = currentProject().tasks.find(t=>t.id===id);
  const more = $('.progress-earlier');
  if (!task || !more) return;
  const list = more.parentElement, offset = list.scrollTop;
  more.outerHTML = progressHistoryRows(task,Number(end));
  list.tabIndex = 0;
  list.focus({preventScroll:true});
  list.scrollTop = offset;
}
function showProgress(id) {
  const task = currentProject().tasks.find(item => item.id === id);
  if (!task) return;
  const fields = '<div class="field full progress-task"><strong>' + esc(task.title) + '</strong><span>已记 ' +
    task.progressLog.length + ' 个进度点</span></div>' +
    field('本次完成了什么',textarea('note','','例如：完成登录页表单校验','required autofocus'),true) +
    '<div class="field full"><h3>进度记录</h3>' + progressHistory(task) + '</div>';
  modal('记进度',formBody('progress-form',fields,cancelButton() + submitButton('保存并加 1 点'),'data-id="' + esc(id) + '"'));
}
async function submitProgress(form) {
  const {id} = form.dataset;
  const task = currentProject().tasks.find(item => item.id === id);
  if (!task) return formError(form,'找不到此任务，请重新打开。');
  const note = new FormData(form).get('note').trim();
  if (!note) return formError(form,'请填写本次完成了什么。');
  if (!await changeProject(project => {
    project.tasks.find(item => item.id === id).progressLog.push({note, recordedAt: new Date().toISOString()});
  })) return formError(form,'保存失败。请检查浏览器存储空间后重试。');
  const scroll = $('.gantt-scroll');
  dialog.close();
  render();
  if (scroll) $('.gantt-scroll')?.scrollTo(scroll.scrollLeft, scroll.scrollTop);
  toast('已加 1 点，任务累计 ' + (task.progressLog.length + 1) + ' 点');
}
function showRecord(kind, id, preset = {}) {
  const project = currentProject();
  const config = KINDS[kind];
  if (!config) return;
  const item = project[kind].find(record => record.id === id) || {start:today(),due:'',...preset};
  const isTask = kind === 'tasks';
  const isDefect = kind === 'defects';
  const description = isDefect ? '记录复现步骤、预期结果与实际结果' : isTask ? '添加交付说明或验收标准' : '添加背景、范围或验收标准';
  let fields = field(config.single + '名称',input('title',item.title,'required maxlength="120" autofocus'),true) +
    (isDefect ? field('严重程度',select('severity',choices(SEVERITIES,item.severity || 'normal'))) : field('优先级',select('priority',choices(PRIORITIES,item.priority || 'P2')))) +
    field('状态',select('status',choices(config.statuses,item.status || Object.keys(config.statuses)[0]))) +
    (isTask ? '' : !isDefect ? field('目标版本',input('version',item.version,'maxlength="45" placeholder="例如 v1.2"')) :
      field('关联任务',select('task',taskOptions(item.task))));
  fields += dateFields(item.start, item.due, {hideStart:!isTask,milestone:item.milestone});
  if (isTask) {
    fields += roleTaskFields(item) + field('母任务',select('parent',taskOptions(item.parent,item.id))) +
      field('前置任务',select('dependency',taskOptions(item.dependency,item.id))) +
      '<label class="field check"><input type="checkbox" name="milestone"' + (item.milestone ? ' checked' : '') + '>设为里程碑</label>';
  } else if (!isDefect) fields += field('关联任务',select('task',taskOptions(item.task)));
  fields += field(isDefect ? '复现与处理说明' : '说明',textarea('description',item.description,description),true);
  if (isTask && item.id) {
    const children = project.tasks.filter(t=>t.parent===id);
    const details = taskStats(project,item);
    const ref = 'data-id="' + esc(id) + '"';
    fields += '<div class="task-children"><div class="children-head"><strong>子任务' + (details.total ? ' · ' + details.done + '/' + details.total : '') + '</strong>' +
      button('AI 细分','planner','ai','ghost',ref + ' data-mode="subtasks"') + button('添加子任务','add-subtask','plus','',ref) + '</div>' +
      children.map(t=>'<div class="child-item"><input type="checkbox" data-child-check="' + esc(t.id) + '" aria-label="完成子任务 · ' + esc(t.title) + '"' + (t.status==='done'?' checked':'') + '>' +
      recordLink('tasks',t) + '<small>' + dateLabel(t.due) + '</small></div>').join('') +
      (children.length ? '<p>勾选后保存任务即可更新子任务。母任务需要单独确认完成。</p>' : '') + '</div>';
    fields += '<details class="field full task-progress-history"><summary>进度记录 · ' +
      item.progressLog.length + ' 点</summary>' + progressHistory(item) + '</details>';
  }
  if (isTask) {
    fields += '<details class="field full task-progress-history"><summary>批量添加子任务</summary>' +
      textarea('childLines','','每行一项，沿用本任务的日期和阶段','aria-label="批量添加子任务"') + '</details>';
  }
  const title = item.id ? '编辑' + config.single + ' · ' + recordNumber(kind,item) : preset.parent ? '添加子任务' : preset.dependency ? '添加后续任务' : '新建' + config.single;
  const deleteButton = item.id ? button('删除','delete-record','','danger','data-kind="' + kind + '" data-id="' + esc(item.id) + '"') : '';
  modal(title, formBody('record-form',fields,deleteButton + cancelButton() + submitButton('保存' + config.single),
    'data-kind="' + kind + '" data-id="' + esc(item.id) + '"'));
}
async function submitRecord(form) {
  const {kind, id} = form.dataset;
  const project = currentProject();
  const previous = project[kind].find(record => record.id === id);
  const data = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,value.trim()]));
  if (!data.title) return formError(form,'请输入名称。');
  const number = previous?.number || project[kind].reduce((max,t)=>Math.max(max,t.number),0)+1;
  try {
    const dates = readDates(form);
    data.due = dates.due;
    if (kind==='tasks') data.start = dates.start;
    delete data.remaining;
  } catch (err) { return formError(form,err.message); }
  const children = (data.childLines || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  delete data.childLines;
  if (children.some(title=>title.length>120)) return formError(form,'每个子任务名称最多 120 字，请分行填写。');
  const item = { ...previous, ...data, id: id || uid(), number };
  if (kind === 'tasks') {
    item.progressLog = previous?.progressLog || [];
    item.milestone = data.milestone === 'on';
    if (item.milestone) {
      if (!item.due) return formError(form,'里程碑需要设置截止日期。');
      item.start = item.due;
    }
    if (item.start && item.due && item.start > item.due) return formError(form,'截止日期需在开始日期当天或之后。');
    if (item.parent && item.parent===item.dependency && item.parent!==previous?.parent) return formError(form,'母任务和前置任务不能选同一项。');
    if (hasCycle(project.tasks,item.id,item.parent,'parent')) return formError(form,'所选父任务会形成循环。');
    if (hasCycle(project.tasks,item.id,item.dependency,'dependency')) return formError(form,'所选前置任务会形成循环依赖。');
    item.completedOn = item.status === 'done' ? previous?.completedOn || today() : '';
  }
  if (!await changeProject(p => {
    if (previous) p[kind] = p[kind].map(record => record.id === item.id ? item : record);
    else p[kind].push(item);
    if (kind !== 'tasks') return;
    const childChecks = new Map([...form.querySelectorAll('[data-child-check]')].map(box=>[box.dataset.childCheck,box.checked]));
    for (const t of p.tasks) {
      if (t.parent!==item.id || !childChecks.has(t.id)) continue;
      const complete = childChecks.get(t.id);
      if ((t.status==='done')===complete) continue;
      t.status = complete ? 'done' : 'todo';
      t.completedOn = complete ? today() : '';
    }
    if (children.length) {
      let childNumber = p.tasks.reduce((max,t)=>Math.max(max,t.number),0);
      const shared = {};
      for (const [key] of ROLES[currentProject().role || activeRole()].extra || []) shared[key] = item[key] || '';
      for (const title of children) p.tasks.push({title,id:uid(),number:++childNumber,parent:item.id,dependency:'',
        start:item.start,due:item.due,phase:item.phase,priority:item.priority,status:'todo',completedOn:'',milestone:false,description:'',progressLog:[],...shared});
    }
  })) return formError(form,'保存失败。请检查浏览器存储空间后重试。');
  dialog.close();
  if (view==='gantt' && kind==='tasks' && item.start && item.due) findTimelineTask(item.id);
  else {
    if (view==='tree' && kind==='tasks') treeLocate(item.id);
    render();
  }
  toast('已保存' + KINDS[kind].single);
}
function confirmDelete(title, message, action, attrs) {
  modal(title, '<div class="dialog-body"><p>' + esc(message) + '</p></div><div class="dialog-actions">' +
    button('确认删除',action,'','danger',attrs) + cancelButton() + '</div>');
}
async function deleteRecord(kind,id) {
  if (!await changeProject(p => {
    p[kind] = p[kind].filter(item => item.id !== id);
    if (kind === 'tasks') {
      p.tasks.forEach(t => {
        if (t.parent === id) t.parent = '';
        if (t.dependency === id) t.dependency = '';
      });
      [...p.requirements,...p.defects].forEach(record => { if (record.task === id) record.task = ''; });
    }
  })) return;
  dialog.close();
  render();
  toast('已删除' + KINDS[kind].single);
}
function projectCard(project) {
  const {total,done,percent,status,ready} = projectProgress(project);
  const active = project.id===state.selected;
  const role = ROLES[project.role];
  const due = project.due ? project.due.replaceAll('-','/') : '';
  const schedule = ready ? status : due ? due+' · '+status : '未设截止日期';
  const count = total ? (total===project.tasks.length?'完成 ':'末级任务完成 ') + done+' / '+total : '暂无任务';
  return '<button type="button" class="project-card' + (active?' selected':'') + '" data-action="switch-project" data-id="' + esc(project.id) + '"' +
    (active?' aria-current="true"':'') + '><span class="project-card-mark">' + icon(role.icon) + '</span>' +
    '<span class="project-info"><span><strong>' + esc(project.name) + '</strong><b>' + (total?percent+'%':'—') + '</b></span>' +
    (project.description ? '<small class="project-detail" title="' + esc(project.description) + '">' + esc(project.description) + '</small>' : '') +
    '<small><span>' + role.name + ' · ' + count + '</span><span class="' + (!ready && due && project.due<today()?'late':'') + '">' + schedule + '</span></small>' +
    (total ? meter(percent) : '') + '</span>' + icon(active?'check':'chevron-right') + '</button>';
}
function showProjects() {
  const filterable = state.projects.length>3;
  const tools = filterable ? '<div class="project-filters"><input type="search" id="project-query" maxlength="120" placeholder="搜索项目名称或说明" autocomplete="off" aria-label="搜索项目名称或说明" autofocus>' +
    '<select aria-label="按职业筛选">' + option('','全部职业') + roleOptions('') + '</select></div>' : '';
  modal('切换项目','<div class="dialog-body project-picker">' + tools + '<div class="project-list">' + state.projects.map(projectCard).join('') +
    '</div><p class="project-empty" hidden>没有匹配的项目。</p><p id="search-error" role="alert" hidden></p></div><div class="dialog-actions">' +
    button('编辑当前项目','edit-project','edit') + button('AI 建项目','planner','ai','','data-mode="project"') + button('新建项目','new-project','plus','primary') + '</div>');
  const body = dialog.querySelector('.project-picker');
  const list = body.querySelector('.project-list');
  const query = body.querySelector('#project-query');
  const role = body.querySelector('select');
  const cards = [...list.children];
  revealProject(list);
  if (!query) return;
  function filter() {
    const term = query.value.trim().toLocaleLowerCase();
    cards.forEach((card,i)=>{
      const p = state.projects[i];
      card.hidden = (!!role.value && role.value!==p.role) ||
        (!!term && ![p.name,p.description].some(text=>text.toLocaleLowerCase().includes(term)));
      if (card.hidden) return;
      card.querySelector('strong').innerHTML = term ? searchText(p.name,term) : esc(p.name);
      if (p.description) card.querySelector('.project-detail').innerHTML = term ? searchText(p.description,term,true) : esc(p.description);
    });
    body.querySelector('.project-empty').hidden = cards.some(card=>!card.hidden);
    list.scrollTop = 0;
  }
  query.oninput = role.onchange = filter;
  body.onkeydown = event=>{
    if (event.isComposing || event.keyCode===229 || event.altKey || event.metaKey || event.ctrlKey || event.target===role) return;
    const visible = cards.filter(card=>!card.hidden);
    if (!visible.length) return;
    if (event.key==='Enter' && event.target===query) {
      event.preventDefault();
      if (!event.repeat) visible[0].click();
    }
    if (event.key!=='ArrowDown' && event.key!=='ArrowUp') return;
    event.preventDefault();
    const index = visible.indexOf(event.target);
    const next = event.key==='ArrowDown' ? index+1 : index===-1 ? visible.length-1 : index-1;
    (visible[next] || query).focus();
  };
}
// Only the paired desktop calls enable(). No native object, credentials, or other
// workspace data is exposed. The one-shot URL carries just a random request id.
const projectPeer = (() => {
  let enabled=false, outbound=null, receiving=false;
  const receipts=new Map(), uncertainIds=new WeakMap();
  const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
  const empty=a=>Array.isArray(a)&&!a.length;
  const object=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).every(k=>keys.includes(k));
  const fields=['id','name','description','role','start','due','tasks','requirements','defects'];
  const taskFields=['id','number','title','phase','start','due','parent','dependency','status','priority','completedOn','progressLog','description','milestone'];
  function checked(project,nonce){
    const text=JSON.stringify(project);
    if (!text || new TextEncoder().encode(text).length>256*1024)
      throw Error('新项目超过 256 KiB，请精简草稿或直接在目标工作区新建。');
    if (/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|(?:api[_ -]?key|password|authorization|access[_ -]?token|密钥|密码)\s*[:=]\s*\S+|\bBearer\s+[\w./+-]{10,})/i.test(text))
      throw Error('新项目可能含有密钥或密码，请移除后再交给另一工作区。');
    const p=JSON.parse(text);
    const invalid=()=>{throw Error('只可交接本次新建的项目和未开始的任务，请核对草稿。');};
    if (!object(p,fields)||!fields.every(k=>Object.hasOwn(p,k))||!validId(p.id)||p.id===nonce||
        !Object.hasOwn(ROLES,p.role)||!Array.isArray(p.tasks)||p.tasks.length>256||!empty(p.requirements)||!empty(p.defects)) invalid();
    try {validateWorkspace({version:3,selected:p.id,projects:[p]});} catch {invalid();}
    if (p.name.length>80 || p.description.length>6000) invalid();
    const extra=ROLES[p.role].extra||[], allowed=taskFields.concat(extra.map(([k])=>k));
    const ids=new Set([p.id]), roots=new Set();
    for (const [index,t] of p.tasks.entries()) {
      if (!object(t,allowed)||!validId(t.id)||ids.has(t.id)||t.id===nonce||t.number!==index+1||
          t.status!=='todo'||t.priority!=='P2'||t.completedOn!==''||t.description!==''||!empty(t.progressLog)||
          t.title.length>120||t.phase.length>60||(t.parent&&(!roots.has(t.parent)||t.dependency))||
          (t.dependency&&!roots.has(t.dependency))) invalid();
      for(const [key,,spec] of extra){
        if(Object.hasOwn(t,key)&&(t[key].length>80||Array.isArray(spec)&&!spec.includes(t[key]))) invalid();
      }
      ids.add(t.id);
      if(!t.parent)roots.add(t.id);
    }
    // Check the live view and the immutable personal copies of hosted records.
    for(const w of [state,storedValue&&JSON.parse(storedValue)]){
      if(w&&w.projects.some(old=>ids.has(old.id)||Object.keys(KINDS).some(k=>old[k].some(row=>ids.has(row.id)))))invalid();
    }
    return p;
  }
  function enable(){
    enabled=AgentClient.enabled===true&&ProjectAccess.coordinated()&&typeof crypto.randomUUID==='function';
    return enabled;
  }
  function take(nonce){
    const request=outbound;
    if (!request || request.nonce!==nonce || !request.project || Date.now()>=request.expires ||
        !request.form.isConnected || !dialog.open || pendingSync || !request.form.hasAttribute('data-creating')) return null;
    const project=request.project;
    request.project=null;
    return project;
  }
  function finish(nonce,status){
    if (!outbound||nonce!==outbound.nonce||!['ok','pending','busy','error','offline','uncertain'].includes(status)) return false;
    if (Date.now()>=outbound.expires) status='uncertain';
    if ((status==='ok'||status==='pending')&&outbound.project) return false;
    const request=outbound;
    clearTimeout(request.timer);
    outbound=null;
    if (status==='uncertain') uncertainIds.set(request.form,request.id);
    request.resolve(status);
    return true;
  }
  function send(form,project){
    if (!enabled||receiving||outbound||!dialog.open||!form.matches('#project-form[data-edit=false],#planner-preview'))return 'busy';
    if (!AgentClient.hub&&navigator.onLine===false)return 'offline';
    if (!navigator.userActivation?.isActive)throw Error('请使用创建按钮或保存快捷键，确认在另一工作区新建项目。');
    const nonce=crypto.randomUUID();
    const payload=checked({...project,id:uncertainIds.get(form)||project.id},nonce);
    return new Promise(resolve=>{
      const timer=setTimeout(()=>finish(nonce,'uncertain'),75000);
      outbound={nonce,form,project:payload,id:payload.id,timer,resolve,expires:Date.now()+75000};
      try {window.open('/#jp-create-'+nonce,'_blank');}
      catch {finish(nonce,'error');}
    });
  }
  function remember(nonce,status){
    receipts.set(nonce,status);
    if (status!=='working')setTimeout(()=>receipts.delete(nonce),180000);
    return status;
  }
  async function saveReceived(nonce,project){
    let status='error';
    try {
      const next=structuredClone(state);
      next.projects.push(project);
      next.selected=project.id;
      modal('正在接收新项目','<form id="peer-progress" data-creating aria-busy="true"><div class="dialog-body" role="status">正在保存新项目…</div></form>');
      dialog.querySelector('[data-action=close]').disabled=true;
      status=await saveCreatedProject(next,AgentClient.hub,()=>{
        const label=dialog.querySelector('#peer-progress [role=status]');
        if(label)label.textContent='正在核对并启用服务器托管…';
      });
    } catch {
      if (state.projects.some(p=>p.id===project.id))status=AgentClient.hub?'pending':'ok';
    } finally {
      receiving=false;
      remember(nonce,status);
      if (dialog.querySelector('#peer-progress'))dialog.close();
    }
    if (status==='error')return toast('接收未完成。原工作区保留了新建表单。');
    if (!dialog.open&&state.selected===project.id) {
      ganttOffset=0;
      route('overview');
      toast(status==='pending'?hostingPendingMessage:'已创建项目 · '+(AgentClient.hub?'已保存到甲骨文':'本机工作区'));
    }
  }
  function receive(nonce,project){
    if (!enabled||!validId(nonce))return 'error';
    if (receipts.has(nonce))return receipts.get(nonce)==='working'?'busy':'error';
    if (receiving||outbound||pendingSync||drag||document.querySelector('dialog[open],form[data-edited=true]')||
        (view==='agent'&&(AgentSpace.isReplay()||[...content.querySelectorAll('textarea')].some(el=>el.value.trim()))))
      return remember(nonce,'busy');
    try {
      if (storageWarning||protectedExample||localStorage.getItem(STORAGE_KEY)!==storedValue||
          AgentClient.hub&&!AgentHosting.canCreateOnServer()) return remember(nonce,'error');
      const draft=checked(project,nonce);
      receiving=true;
      remember(nonce,'working');
      saveReceived(nonce,draft);
      return 'accepted';
    } catch {return remember(nonce,'error');}
  }
  function networkChanged(){
    const field=dialog.querySelector('select[name=saveLocation][data-paired]');
    if (!field||AgentClient.hub||field.form.hasAttribute('data-creating')) return;
    const online=navigator.onLine!==false;
    let server=field.querySelector('option[value=server]');
    if (!server&&online) {
      server=new Option('服务器 · 甲骨文','server');
      field.add(server,0);
    }
    if (server)server.disabled=!online;
    // Never silently change the destination already selected by the user.
    field.disabled=!!field.form.querySelector('[data-source-kind]:not([data-source-kind=new])[aria-pressed=true]')||!online&&field.value==='local';
    field.form.querySelector('#destination-note').textContent=!online&&field.value==='server'?
      '当前离线。请等待连接恢复，或改选本机工作区。':projectLocationNote(field.value);
  }
  window.addEventListener('offline',networkChanged);
  window.addEventListener('online',networkChanged);
  const status=nonce=>receipts.get(nonce)||'error';
  Object.defineProperty(window,'JiepaiPeer',{value:Object.freeze({enable,take,finish,receive,status})});
  return {paired:()=>enabled,send};
})();
const hostingPendingMessage='本机已保留副本。服务器托管尚未确认，请核对项目数据后继续。';
function projectLocationNote(value) {
  if (value==='server') return (projectPeer.paired()&&!AgentClient.hub?'在甲骨文工作区创建。':'项目与任务保存在甲骨文工作区。') +
    '本机保留初始副本。不上传工程文件，请勿填写密钥。';
  if (projectPeer.paired())return AgentClient.hub?
    '在同一窗口的本地工作区创建，项目和任务仅保存在本机。':
    (navigator.onLine===false?'当前离线。':'')+'仅保存在本机工作区，不会自动上传。';
  if (AgentClient.hub) return (AgentHosting.canCreateOnServer() ? '' : '服务器暂不可用。') +
    '仅保存在此入口的本机存储中，不会自动上传。';
  return '仅保存在当前入口。需要服务器时，请先从桌面版切换到「甲骨文」再新建。';
}
function projectLocationField(preferred) {
  const paired = projectPeer.paired();
  const available = AgentClient.hub ? AgentHosting.canCreateOnServer() : paired && navigator.onLine!==false;
  const destination = available && (preferred==='server'||!preferred&&AgentClient.hub) ? 'server' : 'local';
  const options = (available ? option('server','服务器 · 甲骨文',destination) : '') +
    option('local',paired ? '本地工作区' : '仅本机',destination);
  return '<div class="hs-destination"><label class="field"><span>保存位置</span>' +
    '<select name="saveLocation" aria-describedby="destination-note"' + (available ? '' : ' disabled') +
    (paired ? ' data-paired' : '') + '>' + options + '</select></label><p id="destination-note" aria-live="polite">' +
    projectLocationNote(destination) + '</p></div>'+(typeof ProjectStudio==='undefined'?'':ProjectStudio.teamField());
}
// A local commit always precedes server activation. A missing acknowledgement
// leaves a recoverable copy and must not invite a second insertion.
async function saveCreatedProject(next,server,onHosting,selection=null) {
  const projectId=next.selected;
  if (!await persist(next)) return 'error';
  let scope=null;
  if (server) {
    try {
      onHosting();
      scope=await AgentHosting.hostNewProject(projectId,storedValue);
    } catch {return 'pending';}
  }
  if (!pendingSync && state.selected===projectId && (server || !AgentClient.hub) && window.JiepaiProjectCreated) {
    try {
      if (!server && AgentClient.enabled) scope=await AgentWorkflow.ensure(projectId);
      if(selection)await ProjectStudio.activate(scope,currentProject(),selection);
      else await window.JiepaiProjectCreated?.({projectId,location:server?'server':'local',scope});
    } catch (error) { if(selection)return error.importPending?'import-pending':'team-pending'; }
  } else if(selection) {
    return 'team-pending';
  }
  return 'ok';
}
function peerFailure(form,status) {
  if (status==='uncertain') {
    const warning=document.createElement('div');
    warning.className='sync-warning';
    warning.setAttribute('role','alert');
    warning.dataset.peerCheck='';
    warning.textContent='未收到保存结果，请先检查目标工作区，避免重复创建。';
    const retry=document.createElement('button');
    retry.type='button';retry.className='button';retry.textContent='已确认未保存，允许重试';
    retry.onclick=()=>{warning.remove();if(!pendingSync)form.querySelector('[type=submit]').disabled=false;};
    warning.append(retry);
    form.querySelector('.dialog-body').prepend(warning);
    form.querySelector('[type=submit]').disabled=true;
    warning.scrollIntoView({block:'nearest'});
    return;
  }
  formError(form,({
    busy:'目标工作区正在处理其他操作。请先保存并关闭那里的草稿，再重试。',
    offline:'服务器暂不可用。请检查甲骨文连接，或改选本机。'
  })[status]||'目标工作区未能接收项目。请核对连接和保存位置后重试，草稿已保留。');
}
async function createNewProject(form,next,count=0) {
  if (form.hasAttribute('data-creating') || form.querySelector('[data-peer-check]') || pendingSync || !form.isConnected) return;
  const project = next.projects.find(p=>p.id===next.selected);
  if (!project||state.projects.some(p=>p.id===project.id)) return formError(form,'项目已存在，请核对当前项目。');
  const destination = form.elements.saveLocation;
  const server = destination.value==='server';
  const transfer = projectPeer.paired() && destination.hasAttribute('data-paired') && server!==AgentClient.hub;
  let selection=null;
  try {
    if(typeof ProjectStudio!=='undefined')selection=ProjectStudio.selection(form,transfer);
  } catch(error){return formError(form,error.message);}
  const submit = form.querySelector('[type=submit]');
  const label = submit.textContent;
  const controls = [...dialog.querySelectorAll('input:enabled,select:enabled,textarea:enabled,button:enabled')];
  form.setAttribute('data-creating','');
  form.setAttribute('aria-busy','true');
  controls.forEach(el=>el.disabled=true);
  submit.textContent = transfer?'等待目标工作区…':'正在保存…';
  let status;
  try {
    // No await before send(): WebView2 requires the original user gesture.
    status=transfer ? await projectPeer.send(form,project) :
      await saveCreatedProject(next,server,()=>{submit.textContent='正在保存项目…';},selection);
  } catch (error) {
    return formError(form,error.message||'未能保存项目，请核对后重试。');
  } finally {
    form.removeAttribute('data-creating');
    form.removeAttribute('aria-busy');
    controls.forEach(el=>el.disabled=false);
    submit.textContent = label;
    if (pendingSync && form.isConnected) showSyncWarning();
  }
  if (!form.isConnected || !dialog.open) return;
  if(status==='import-pending'){
    dialog.close();AgentSpace.enter();
    return toast('项目已保存，工程关联待核对。请在「工程交付 → 工程来源」中查看或重试。');
  }
  if(status==='team-pending'){
    dialog.close();route('overview');return toast(selection?.ticket?'项目已保存。请在「团队与资源」确认团队，再到「工程交付 → 工程来源」核对关联。':'项目已保存，团队或版本库尚未启用。请在「团队与资源」和「工程交付」中核对。');
  }
  if (status!=='ok' && status!=='pending') {
    if (transfer) return peerFailure(form,status);
    return formError(form,'未能保存到本机，请检查存储空间和工作区状态。草稿已保留。');
  }
  dialog.close();
  if (transfer) return toast(status==='pending'?'目标工作区已保存副本，请在甲骨文工作区核对托管状态。':
    server?'项目已在甲骨文工作区创建。':'项目已在本地工作区创建。');
  ganttOffset = 0;
  if(selection&&status==='ok'){
    AgentSpace.enter();
    toast(selection.ticket?'已关联工程，尚未开工。可先和总设计师讨论或选择「分析工程」。':'团队已初始化。请先与总设计师讨论方案。');
    return;
  }
  route(status==='ok' && count && VIEWS.tree ? 'tree' : 'overview');
  toast(status==='pending' ? hostingPendingMessage+(selection?.ticket?' 确认后请在「工程交付 → 工程来源」重新接入。':'') :
    '已创建项目' + (count ? '，共 ' + count + ' 项任务' : '') + (server ? ' · 已保存到甲骨文' : ' · 仅本机'));
}
function showProjectForm(edit) {
  const project = edit ? currentProject() : {};
  const role = project.role || activeRole();
  const fields = (!edit && typeof ProjectStudio!=='undefined'?ProjectStudio.sourceField():'') +
    field('项目名称',input('name',project.name,'required maxlength="80" autofocus'),true) +
    dateFields(edit ? project.start : today(),project.due) +
    field('职业界面',select('role',roleOptions(role)),edit) +
    (edit ? '' : field('项目模板',select('template',option('empty','空白项目') + option('starter',ROLES[role].template)))) +
    (edit ? '' : projectLocationField()) +
    field('项目说明',textarea('description',project.description,'记录目标和交付范围'),true);
  const remove = edit ? (state.projects.length>1 ? button('删除项目','delete-project','','danger') : '') :
    button('AI 建项目','planner','ai','ghost push-left','data-mode="project"');
  modal(edit ? '编辑项目' : '新建项目',formBody('project-form',fields,remove + cancelButton() + submitButton(edit ? '保存项目' : '创建项目'),'data-edit="' + edit + '"'));
}
async function submitProject(form) {
  if (form.hasAttribute('data-creating') || pendingSync) return;
  const data = new FormData(form);
  const name = data.get('name').trim();
  const description = data.get('description').trim();
  if (!name) return formError(form,'请输入项目名称。');
  const edit = form.dataset.edit === 'true';
  const role = data.get('role');
  let dates;
  try { dates = readDates(form); } catch (err) { return formError(form,err.message); }
  const next = structuredClone(state);
  if (edit) {
    const project = next.projects.find(p => p.id === next.selected);
    Object.assign(project,{name,description,role,...dates});
  } else {
    const project = makeProject(name,description,false,{...dates,role});
    if (data.get('template') === 'starter') applyTemplate(project);
    next.projects.push(project);
    next.selected = project.id;
    return createNewProject(form,next);
  }
  if (!await persist(next)) return formError(form,'保存失败。请检查浏览器存储空间后重试。');
  dialog.close();
  render();
  toast('已更新项目');
}
function searchHits(term,all,type) {
  if (!term) return [];
  const hits = [];
  for (const project of all ? state.projects : [currentProject()]) {
    if (all && !type && project.name.toLocaleLowerCase().includes(term)) {
      hits.push({project,rank:project.name.toLocaleLowerCase()===term ? 0 : 1});
    }
    for (const kind of type ? [type] : Object.keys(KINDS)) {
      for (const item of project[kind]) {
        const match = recordMatch(kind,item,term);
        if (match) hits.push({project,kind,item,...match});
      }
    }
  }
  return hits.sort((a,b)=>a.rank-b.rank || Number(b.project.id===state.selected)-Number(a.project.id===state.selected));
}
function searchText(text,term,excerpt=false) {
  const start = text.toLocaleLowerCase().indexOf(term);
  if (start<0) return esc(text);
  const end = start+term.length;
  const before = excerpt && start>18 ? '…'+text.slice(start-18,start) : text.slice(0,start);
  const after = excerpt && text.length>end+45 ? text.slice(end,end+45)+'…' : text.slice(end);
  return esc(before) + '<mark>' + esc(text.slice(start,end)) + '</mark>' + esc(after);
}
function showSearch() {
  modal('搜索项目内容','<div class="dialog-body global-finder">' +
    '<input type="search" id="global-search" role="combobox" aria-controls="search-results" aria-autocomplete="list" aria-expanded="false" autofocus aria-label="搜索项目内容" autocomplete="off" placeholder="搜索名称、编号或进度内容">' +
    '<div class="finder-tools"><select id="search-scope" aria-label="搜索范围">' + option('current','当前项目') + option('all','全部项目') + '</select>' +
    '<select id="search-type" aria-label="记录类型">' + option('','全部类型') + Object.entries(KINDS).map(([id,c])=>option(id,c.single)).join('') +
    '</select><span id="search-total" role="status"></span></div>' +
    '<div id="search-results" class="search-results" role="listbox" aria-label="搜索结果"></div>' +
    '<div id="search-message" class="empty"></div><p id="search-error" class="form-error" role="alert" hidden></p><div id="search-pages" hidden>' +
    '<button type="button" class="button ghost" data-offset="-1">上一页</button><span></span>' +
    '<button type="button" class="button ghost" data-offset="1">下一页</button></div>' +
    '<div class="finder-hint">↑ ↓ 选择　Enter 打开　Esc 关闭</div></div>');
  const refresh = () => refreshSearch($('#global-search').value);
  $('#search-scope').onchange = $('#search-type').onchange = refresh;
  refresh();
}
function refreshSearch(query) {
  const term = query.trim().toLocaleLowerCase();
  const all = $('#search-scope').value==='all';
  const hits = searchHits(term,all,$('#search-type').value);
  const input = $('#global-search'), results = $('#search-results'), pages = $('#search-pages');
  const limit = 24, total = hits.length;
  let cursor = 0;
  $('#search-error').hidden = true;
  $('#search-total').textContent = term ? total + ' 项' : '';
  $('#search-message').hidden = !!total;
  $('#search-message').textContent = !term ? '可查找任务、需求、缺陷和进度记录。' :
    !all && state.projects.length>1 ? '当前项目中没有匹配项。可改为搜索全部项目。' : '没有匹配项。';
  input.setAttribute('aria-expanded',String(!!total));
  pages.hidden = total<=limit;
  results.hidden = !total;
  function paint() {
    const first = cursor - cursor%limit;
    results.innerHTML = hits.slice(first,first+limit).map(({project,kind,item,rank,context},offset)=>{
      const attrs = item ? 'data-action="record" data-kind="' + kind + '" data-id="' + esc(item.id) +
        '" data-project="' + esc(project.id) + '"' : 'data-action="switch-project" data-id="' + esc(project.id) + '"';
      const fields = item ? [KINDS[kind].single,recordNumber(kind,item),RECORD_STATUS[item.status][0],all?project.name:''] :
        ['项目',project.id===state.selected?'当前项目':'打开概览'];
      return '<button type="button" role="option" tabindex="-1" class="project-card" id="search-hit-' + (first+offset) +
        '" aria-selected="false" ' + attrs + '><span class="project-card-mark">' + icon(item ? KINDS[kind].icon : 'folder') +
        '</span><span><strong title="' + esc(item?.title || project.name) + '">' + searchText(item?.title || project.name,term) + '</strong><small title="' + esc(project.name) + '">' +
        fields.filter(Boolean).map(value=>searchText(value,term)).join(' · ') + '</small>' +
        (context ? '<span class="finder-excerpt">' + (rank===3 ? '进度 · ' : '') + searchText(context,term,true) + '</span>' : '') +
        '</span>' + icon('chevron-right') + '</button>';
    }).join('');
    hydrate(results);
    pages.querySelector('span').textContent = Math.floor(cursor/limit)+1 + ' / ' + Math.ceil(total/limit);
    pages.querySelector('[data-offset="-1"]').disabled = first===0;
    pages.querySelector('[data-offset="1"]').disabled = first+limit>=total;
    results.scrollTop = 0;
  }
  function selectHit(next,refresh=false) {
    const index = total ? (next+total)%total : 0;
    const redraw = refresh || Math.floor(index/limit)!==Math.floor(cursor/limit);
    cursor = index;
    if (redraw) paint();
    const hit = $('#search-hit-'+index);
    if (!hit) return input.removeAttribute('aria-activedescendant');
    results.querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');
    hit.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',hit.id);
    if (!refresh) hit.scrollIntoView({block:'nearest'});
  }
  input.onkeydown = event=>{
    if (event.isComposing || event.keyCode===229 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key==='Escape') {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (!total) return;
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault();
      selectHit(cursor+(event.key==='ArrowDown'?1:-1));
    } else if (event.key==='Enter') {
      event.preventDefault();
      if (!event.repeat) $('#search-hit-'+cursor)?.click();
    }
  };
  for (const page of pages.querySelectorAll('button')) page.onclick=()=>{
    selectHit((Math.floor(cursor/limit)+Number(page.dataset.offset))*limit);
    input.focus({preventScroll:true});
  };
  selectHit(0,true);
}
async function selectProject(id) {
  if (id===state.selected) return true;
  if (!state.projects.some(p=>p.id===id)) return false;
  if (await persist({...state,selected:id})) return true;
  const error = $('#search-error');
  if (error) {
    error.hidden = false;
    error.textContent = '未能切换项目。' + $('#toast').textContent;
    error.scrollIntoView({block:'nearest'});
  }
  return false;
}
function backupCounts(projects) {
  const c = workspaceCounts(projects);
  return c.tasks+' 项任务 · '+c.notes+' 个进度点 · '+c.requirements+' 条需求 · '+c.defects+' 个缺陷';
}
function recoveryOptions() {
  if (!storageWarning) return '';
  return '<div class="recovery-notice"><p>'+esc(storageWarning)+'</p>' +
    (damagedOriginal!==null ? '<p>可先保存未经解析的原始文本。文件可能包含私人信息，请妥善保管。</p>' +
      button('下载异常原件','export-original','export') : '') + '</div>';
}
function showSettings() {
  modal('数据管理','<div class="dialog-body backup-home">' + recoveryOptions() +
    (typeof AgentHosting!=='undefined'?AgentHosting.settings():'')+
    (!protectedExample ? '<section><h3>本机工作区 · '+state.projects.length+' 个项目</h3><p>' + backupCounts(state.projects) + '</p>' +
      '<div class="data-buttons">' + button('导出备份','export','export','primary') + button('仅导出当前项目','export-project') + '</div>' +
      '<p class="backup-current">当前项目 · ' + esc(currentProject().name) + '</p></section>' : '') +
    '<section><h3>从 JSON 恢复</h3><p>先预览备份内容，再选择' + (storageWarning ? '' : '取回单个项目或') +
    '替换整个工作区。文件只在本机读取。</p><div class="data-buttons">' + button('导入备份','import','upload') +
    '<span role="status" class="backup-loading" hidden>正在读取…</span></div></section></div>');
  const home=dialog.querySelector('.backup-home'), expected=storedValue;
  if (!storageWarning && expected && ProjectAccess.needsLock()) {
    Promise.resolve().then(()=>ProjectAccess.exclusive(()=>ProjectAccess.checkRevision(expected))).catch(()=>{
      if (!home.isConnected || expected!==storedValue) return;
      home.insertAdjacentHTML('beforeend','<section class="recovery-notice"><h3>本机修订待核对</h3>'+
        '<p>请关闭其他编辑窗口、刷新页面并先导出备份。核实当前内容无误后，可重新登记修订。现有 Agent 绑定将失效，个人项目保持原样。</p>'+
        button('已核对当前内容，重新登记','reconcile-revision')+'</section>');
      home.querySelector('[data-action=reconcile-revision]').onclick=async()=>{
        try {await ProjectAccess.reconcile(expected);dialog.close();toast('已重新登记，后续委派请重新确认绑定。');}
        catch {toast('暂时无法核对，请保留备份并刷新后重试。');}
      };
    });
  }
}
function downloadLocalFile(text, filename, type) {
  const blob = new Blob([text],{type});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
function exportWorkspace(currentOnly=false) {
  if (protectedExample) return;
  if(typeof AgentHosting!=='undefined'&&AgentHosting.has())return AgentHosting.exportNow(currentOnly).catch(e=>toast(e.message));
  const project = currentProject();
  const snapshot = currentOnly ? {version:state.version,role:project.role,selected:project.id,projects:[project]} : state;
  const prefix = currentOnly ? '节拍单项目-' : '节拍项目备份-';
  downloadLocalFile(ProjectAccess.exportJSON(snapshot),prefix+today()+'.json','application/json');
}
function reviewBackup(backup, filename, version) {
  const options = backup.projects.map((p,index)=>option(p.id,(index+1)+' · '+p.name,backup.selected)).join('');
  const hasCopy = !storageWarning;
  const restoreText = protectedExample ? '恢复将替换目前无法读取的本地数据。' :
    '恢复文件中的全部 '+backup.projects.length+' 个项目，将替换本机现有的 '+state.projects.length+' 个项目。';
  const source = '<h3>'+esc(filename)+'</h3><p>'+backup.projects.length+' 个项目 · '+backupCounts(backup.projects)+'</p>' +
    (version<3 ? '<p>已按旧版格式读取，确认后将转换为当前格式。</p>' : '');
  modal('导入工作区备份','<div class="dialog-body backup-review">' + recoveryOptions() +
    '<section>' + source + '</section><section><label class="field"><span>' + (hasCopy?'取回单个项目':'查看备份中的项目') +
    '</span><select id="backup-project" autofocus>' + options + '</select></label><p id="backup-preview" role="status"></p>' +
    (hasCopy ? '<div class="data-buttons">' + button('添加为副本','copy-import','plus','primary') +
      '<span>只添加所选项目，保留本机所有项目。</span></div>' : '') + '</section>' +
    '<section><h3>替换整个工作区</h3><p>' + restoreText + '</p><div class="data-buttons">' +
    (!protectedExample ? button('先导出本机备份','export','export') : '') + button('导入并替换','apply-import','upload','danger') +
    '</div></section><p role="alert" class="form-error" hidden></p></div><div class="dialog-actions">' + cancelButton() + '</div>');
  const pick = $('#backup-project');
  const chosen = () => backup.projects[pick.selectedIndex];
  pick.onchange = () => {
    const p = chosen();
    $('#backup-preview').textContent = ROLES[p.role].name+' · '+backupCounts([p]);
  };
  pick.onchange();
  const commit = async asCopy=>{
    if (!pick.isConnected || !dialog.open || (asCopy && storageWarning)) return;
    const next = asCopy ? appendProjectCopy(state,chosen()) : backup;
    if (!await persist(next,!asCopy)) return formError($('.backup-review'),$('#toast').textContent);
    dialog.close();
    calendarOffset = ganttOffset = 0;
    route('overview');
    toast(asCopy ? '已添加项目副本' : '已导入工作区备份');
  };
  if (hasCopy) $('.backup-review [data-action=copy-import]').onclick = ()=>commit(true);
  $('.backup-review [data-action=apply-import]').onclick = ()=>commit(false);
}
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  const source = $('.backup-home [data-action=import]');
  if (!file || !source || source.disabled) return;
  source.disabled = true;
  $('.backup-loading').hidden = false;
  try {
    const text = await file.text();
    if (!source.isConnected || !dialog.open) return;
    const raw = JSON.parse(text.replace(/^\uFEFF/,''));
    reviewBackup(validateWorkspace(raw),file.name,raw.version);
  } catch (err) {
    if (!source.isConnected || !dialog.open) return;
    const issue = err instanceof SyntaxError ? '文件不是有效的 JSON。' :
      err.message?.startsWith('备份') ? err.message : '无法读取该文件，请选择有效的节拍备份。';
    modal('无法导入备份','<div class="dialog-body"><p>' + esc(issue) + ' 当前项目未被修改。</p></div>' +
      '<div class="dialog-actions">' + button('返回数据管理','settings') + button('关闭','close') + '</div>');
  }
});
const narrowScreen = globalThis.matchMedia?.('(max-width:760px)');
const usesDrawer = () => narrowScreen?.matches ?? (innerWidth<=760);
function closeMenu() {
  const sidebar = $('#sidebar');
  if (!sidebar.classList.contains('is-open')) return;
  sidebar.classList.remove('is-open');
  sidebar.removeAttribute('role');
  sidebar.removeAttribute('aria-modal');
  $('.nav-overlay').hidden = true;
  $('.workspace').inert = false;
  $('.menu-toggle').setAttribute('aria-expanded','false');
  if (usesDrawer()) $('.menu-toggle').focus({preventScroll:true});
}
function toggleMenu() {
  const sidebar = $('#sidebar');
  if (!usesDrawer() || sidebar.classList.contains('is-open')) return closeMenu();
  sidebar.classList.add('is-open');
  sidebar.setAttribute('role','dialog');
  sidebar.setAttribute('aria-modal','true');
  $('.nav-overlay').hidden = false;
  $('.menu-toggle').setAttribute('aria-expanded','true');
  $('.workspace').inert = true;
  sidebar.scrollTop = 0;
  revealProject($('#project-control'));
  $('.menu-dismiss').focus({preventScroll:true});
}
narrowScreen?.addEventListener?.('change',()=>{
  closeMenu();
  if (!usesDrawer()) revealProject($('#project-control'));
});
function refreshAppearance() {
  applyAppearance();
  const dark = document.documentElement.dataset.theme === 'dark';
  const toggle = $('[data-action="toggle-theme"]');
  toggle.title = dark ? '切换到日间模式' : '切换到夜间模式';
  toggle.setAttribute('aria-label',toggle.title);
  toggle.innerHTML = icon(dark ? 'sun' : 'moon');
  hydrate(toggle);
  const css = getComputedStyle(document.documentElement);
  const solid = css.getPropertyValue('--accent-solid').trim();
  const ink = css.getPropertyValue('--on-accent').trim();
  $('meta[name="theme-color"]').content = css.getPropertyValue('--bg').trim();
  const favicon = $('link[rel="icon"]');
  if (!favicon.dataset.source) favicon.dataset.source = favicon.getAttribute('href');
  favicon.href = favicon.dataset.source.replace('%23087963',encodeURIComponent(solid)).replace('white',encodeURIComponent(ink));
  const settings = $('[data-action="appearance"]');
  settings.title = '外观设置 · ' + MODE_NAMES[appearance.mode] + ' · ' + COLOR_NAMES[appearance.accent] + '色';
  dialog.querySelectorAll('[data-action="set-theme"]').forEach(el=>
    el.setAttribute('aria-pressed',String(appearance.mode === el.dataset.theme)));
  dialog.querySelectorAll('[data-action="set-accent"]').forEach(el=>
    el.setAttribute('aria-pressed',String(appearance.accent === el.dataset.accent)));
}
function setAppearance(changes) {
  appearance = {...appearance,...changes};
  refreshAppearance();
  const status = $('#appearance-note');
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance));
    if (status) status.textContent = '外观已保存，适用于本机的所有项目。';
  } catch {
    const warning = '无法保存外观，当前选择仅在此页面有效。';
    if (status) status.textContent = warning;
    else toast(warning);
  }
}
function showAppearance() {
  const modes = Object.entries(MODE_NAMES).map(([mode,title])=>
    '<button type="button" class="mode-option" data-action="set-theme" data-theme="' + mode + '" ' +
    (appearance.mode===mode ? 'autofocus' : '') + '><span class="mode-preview" aria-hidden="true">' +
    '<i></i><i></i><i></i></span><span>' + title + '</span></button>').join('');
  const colors = Object.entries(COLOR_NAMES).map(([accent,title])=>
    '<button type="button" class="swatch-option" data-action="set-accent" data-accent="' + accent + '" aria-label="' + title +
    '色"><span class="swatch">' + icon('check') + '</span><span>' + title + '</span></button>').join('');
  modal('外观设置','<div class="dialog-body appearance-body">' +
    '<h3 id="mode-label">显示模式</h3><div class="mode-grid" role="group" aria-labelledby="mode-label">' + modes + '</div>' +
    '<h3 id="accent-label">主题色</h3><div class="swatch-grid" role="group" aria-labelledby="accent-label">' + colors +
    '</div><p id="appearance-note" role="status">选择后立即生效，适用于本机的所有项目。</p></div>' +
    '<div class="dialog-actions">' + button('恢复默认','reset-appearance','','ghost push-left') +
    button('完成','close','','primary') + '</div>');
  refreshAppearance();
}
const actions = {
  appearance: showAppearance,
  'toggle-theme': () => setAppearance({mode:document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'}),
  'set-theme': ({theme}) => { if (Object.hasOwn(MODE_NAMES,theme)) setAppearance({mode:theme}); },
  'set-accent': ({accent}) => { if (Object.hasOwn(COLOR_NAMES,accent)) setAppearance({accent}); },
  'reset-appearance': () => setAppearance({mode:'light',accent:'green'}),
  menu: toggleMenu,
  'close-menu': closeMenu,
  roles: showRoles,
  'choose-role': ({role}) => chooseRole(role),
  delegate: ({id}) => AgentSpace.enter(id),
  'data-location': () => {dialog.close();queueMicrotask(()=>{if(view==='agent')AgentSpace.openPanel('hosting');else AgentSpace.openHosting();});},
  'hub-hosting': () => AgentSpace.openHosting(),
  'windows-history': () => AgentHosting.history(),
  goto: ({view}) => route(view),
  focus: ({key}) => { filters.focus = key; render(); },
  month: ({offset}) => { calendarOffset = offset==='0' ? 0 : calendarOffset+Number(offset); render(); },
  day: ({day}) => showDay(day),
  'study-day': ({day}) => {
    filters.studyDay = filters.studyDay===day ? '' : day;
    filters.studyMore = false;
    render();
    const target = day ? $('.study-days [data-day="'+CSS.escape(day)+'"]') : $('.study-days button');
    target?.focus({preventScroll:true});
  },
  'subject-task': ({subject,day}) => showRecord('tasks','',{subject,due:day}),
  'phase-task': ({phase}) => showRecord('tasks','',{phase}),
  'role-section': ({index}) => openRoleSection(Number(index)),
  'trend-day': ({day}) => showTrendDay(day),
  'day-task': ({day}) => showRecord('tasks','',{start:day<today()?day:today(),due:day}),
  'use-template': async () => {
    if (currentProject().tasks.length) return;
    if (await changeProject(applyTemplate)) { render(); toast('已添加模板任务'); }
  },
  planner: ({mode,id}) => showPlanner(mode,id),
  'edit-record': ({kind,id}) => showRecord(kind,id),
  'new-record': ({kind}) => showRecord(kind),
  'follow-task': ({id}) => showRecord('tasks','',{dependency:id}),
  'add-subtask': ({id}) => {
    const target = currentProject().tasks.find(t=>t.id===id);
    if (!target) return;
    const preset = {parent:id,phase:target.phase};
    for (const [key] of ROLES[currentProject().role || activeRole()].extra || []) preset[key] = target[key] || '';
    showRecord('tasks','',preset);
  },
  close: () => dialog.close(),
  record: async ({kind,id,project}) => {
    if (project && project!==state.selected) {
      if (!state.projects.find(p=>p.id===project)?.[kind].some(item=>item.id===id)) return;
      if (!await selectProject(project)) return;
      calendarOffset = ganttOffset = 0;
      route(kind);
    }
    showRecord(kind,id);
  },
  progress: ({id}) => showProgress(id),
  journal: showJournal,
  'earlier-progress': earlierProgress,
  'journal-tasks': () => { dialog.close(); route('tasks'); },
  projects: showProjects,
  'edit-project': () => showProjectForm(true),
  'new-project': () => showProjectForm(false),
  'switch-project': async ({id}) => {
    const origin = view;
    if (!await selectProject(id)) return;
    // The user may have opened Agent while the storage lock was finishing.
    // Preserve that navigation, rebind only if it rendered the prior project.
    if (view === 'agent' && origin !== 'agent') {
      if ($('#project-control .current')?.dataset.id !== state.selected) render();
      return;
    }
    dialog.close();
    calendarOffset = ganttOffset = 0;
    route('overview');
  },
  'delete-project': () => confirmDelete('删除项目','将删除「' + currentProject().name + '」和该项目的所有记录。','confirm-project',''),
  'confirm-project': async () => {
    const projects = state.projects.filter(p => p.id !== state.selected);
    if (!projects.length || !await persist({...state,projects,selected:projects[0].id})) return;
    dialog.close();
    ganttOffset = 0;
    route('overview');
    toast('已删除项目');
  },
  'delete-record': ({kind,id}) => {
    const item = currentProject()[kind].find(record => record.id === id);
    confirmDelete('删除' + KINDS[kind].single,'将删除「' + item.title + '」。' + (kind === 'tasks' ? '关联该任务的引用也会清除。' : ''),
      'confirm-record','data-kind="' + kind + '" data-id="' + esc(id) + '"');
  },
  'confirm-record': ({kind,id}) => deleteRecord(kind,id),
  drill: ({kind,filter}) => route(kind,filter === 'late' ? {taskFilter: 'late'} : {status:filter || ''}),
  'list-options': () => {
    filters.expanded = !filters.expanded;
    $('.filters-trigger').setAttribute('aria-expanded',String(filters.expanded));
  },
  'status-filter': ({filter}) => {
    filters.status = filter;
    render();
    $('.list-summary .selected')?.focus({preventScroll:true});
  },
  'fold-task': ({id}) => {
    const folded = filters.folded ??= new Set();
    if (folded.has(id)) folded.delete(id);
    else folded.add(id);
    refreshList();
    document.querySelector('.task-fold[data-id="' + CSS.escape(id) + '"]')?.focus({preventScroll:true});
  },
  'clear-filters': () => {
    filters = view === 'tasks' ? {layout:filters.layout,folded:filters.folded,order:filters.order} : {};
    render();
  },
  alerts: () => modal('项目风险提醒',riskList(risks(currentProject()))),
  search: showSearch,
  'global-team':()=>ProjectStudio.openTeam(),
  settings: showSettings,
  'storage-warning': showSettings,
  export: () => exportWorkspace(),
  'export-project': () => exportWorkspace(true),
  'export-original': () => {
    if (damagedOriginal!==null) downloadLocalFile(damagedOriginal,'节拍异常原件-'+today()+'.txt','text/plain;charset=utf-8');
  },
  import: () => $('#import-file').click(),
  'timeline-picker': () => showTimelinePicker(),
  'timeline-unscheduled': () => showTimelinePicker(true),
  'timeline-locate': ({id}) => findTimelineTask(id),
  'gantt-prev': () => shiftTimeline(-1),
  'gantt-next': () => shiftTimeline(1),
  'gantt-today': () => shiftTimeline(0)
};
document.addEventListener('click',event => {
  const trigger = event.target.closest('[data-help]');
  if (trigger) {
    event.preventDefault();
    showSectionHelp(trigger);
    return;
  }
  const anchor = event.target.closest('.nav-link[href],.brand');
  if (anchor && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    route(anchor.hash.slice(1));
    return;
  }
  const control = event.target.closest('[data-action]');
  if (!control) return;
  if (control.closest('#sidebar') && control.dataset.action!=='close-menu') closeMenu();
  const action = control.dataset.action;
  const run = () => actions[action==='day' && event.shiftKey ? 'day-task' : action]?.(control.dataset);
  const transfersProject = action==='planner' && control.dataset.mode==='project' && dialog.querySelector('#project-form[data-edit="false"]');
  if (dialog.open && !transfersProject && ['close','planner','record','add-subtask','delete-record','delete-project'].includes(action)) return leaveEditor(run);
  run();
});
document.addEventListener('keydown',event => {
  if (event.isComposing || event.keyCode===229 || event.defaultPrevented) return;
  if (view==='agent' && AgentClient.enabled && !dialog.open)return;
  if ($('#section-help').open || discardEdits.open) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') event.preventDefault();
    return;
  }
  if (!dialog.open && event.key==='Tab' && $('#sidebar').classList.contains('is-open')) {
    const entries = [...$('#sidebar').querySelectorAll('a[href],button:enabled')].filter(el=>el.getClientRects().length);
    if (event.target===(event.shiftKey ? entries[0] : entries.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? entries.at(-1) : entries[0]).focus();
    }
    return;
  }
  if (event.key==='Escape' && drag) {
    event.preventDefault();
    drag.cancelled = true;
    resetBar(drag);
    return;
  }
  if (!dialog.open && !drag && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
      event.key.toLowerCase()==='z' && !event.target.closest('input:not([type=checkbox]),textarea,[contenteditable]')) {
    const undo = $('#toast button');
    if (undo) {
      event.preventDefault();
      if (!event.repeat) undo.click();
    }
    return;
  }
  if (dialog.open && (event.ctrlKey || event.metaKey) && event.key==='Enter' && !event.altKey) {
    const form = dialog.querySelector(localEditors);
    const submit = form?.querySelector('[type=submit]');
    if (submit) {
      event.preventDefault();
      if (!event.repeat && !pendingSync && !submit.disabled) form.requestSubmit(submit);
    }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (!dialog.open) { closeMenu(); showSearch(); }
    else $('#global-search')?.select();
  } else if (!dialog.open && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.target.closest('input,textarea,select,[contenteditable]') && event.key.toLowerCase() === 'n') {
    event.preventDefault();
    closeMenu();
    showRecord('tasks');
  } else if (event.key === 'Escape' && !dialog.open) {
    closeMenu();
  }
});
content.addEventListener('toggle',event=>{
  if (event.target.matches('.study-overdue')) filters.studyOverdue = event.target.open;
  if (event.target.matches('.study-more')) filters.studyMore = event.target.open;
  if (event.target.matches('.code-parents') && !filters.codeModule && !filters.codeRelated && !filters.codeQuery) filters.codeParents = event.target.open;
  if (event.target.matches('.code-links') && !filters.codeRelated && !filters.codeQuery) {
    const expanded = filters.codeExpanded ??= new Set();
    if (event.target.open) expanded.add(event.target.dataset.id);
    else expanded.delete(event.target.dataset.id);
  }
},true);
document.addEventListener('input',event => {
  if (event.target.id === 'global-search') refreshSearch(event.target.value);
  if (event.target.id === 'cad-search') {
    filters.cadQuery = event.target.value;
    refreshCad();
  }
  if (event.target.id === 'code-search') {
    filters.codeQuery = event.target.value;
    refreshCode();
  }
  if (event.target.id === 'record-search') {
    filters.query = event.target.value;
    refreshList();
  }
});
document.addEventListener('change',event => {
  if (event.target.matches('[name="studioTeam"],[name="saveLocation"]')&&typeof ProjectStudio!=='undefined')ProjectStudio.locationChanged(event.target.form);
  if (event.target.matches('.hs-destination [name="saveLocation"]')) {
    event.target.form.querySelector('#destination-note').textContent = projectLocationNote(event.target.value);
    return;
  }
  if (event.target.matches('#project-form [name="role"]')) {
    const template = event.target.form.elements.template;
    if (template) template.options[1].textContent = ROLES[event.target.value].template;
    return;
  }
  const key = event.target.dataset.change;
  if (!key) return;
  if (key === 'cadReview') return changeCadReview(event.target);
  if (key === 'completion') {
    setCompletion(event.target.dataset.kind, event.target.dataset.id, event.target.checked);
    return;
  }
  if (key === 'scale') {
    scale = event.target.value;
  } else filters[key] = event.target.value;
  render();
  document.querySelector('[data-change="' + key + '"]')?.focus();
});
document.addEventListener('submit',event => {
  if (event.target.id==='timeline-go') {
    event.preventDefault();
    gotoTimelineDate(event.target.elements.anchor.value);
    $('#timeline-go input')?.focus({preventScroll:true});
    return;
  }
  if (!['record-form','progress-form','project-form'].includes(event.target.id)) return;
  event.preventDefault();
  if (event.target.id === 'progress-form') submitProgress(event.target);
  else if (event.target.id === 'record-form') submitRecord(event.target);
  else submitProject(event.target);
});

let drag;
function resetBar(gesture) {
  gesture.tip?.remove();
  gesture.bar.classList.remove('dragging');
  gesture.bar.style.translate = '';
  gesture.bar.title = gesture.title;
}
function cancelDrag() {
  if (!drag) return;
  resetBar(drag);
  drag = undefined;
}
function shiftedDates(task,delta) {
  if (dayNumber(task.start)+delta<dayNumber('0001-01-01') || dayNumber(task.due)+delta>dayNumber('9999-12-31')) return null;
  return {start:shift(task.start,delta),due:shift(task.due,delta)};
}
content.addEventListener('pointerdown',event => {
  const bar = event.target.closest('.gantt-bar');
  if (!bar || event.button !== 0 || !event.isPrimary) return;
  cancelDrag();
  const task = currentProject().tasks.find(t=>t.id===bar.dataset.id);
  if (!task) return;
  drag = {bar, task, title:bar.title, id:event.pointerId, start:event.clientX, delta:0, moved:false, px:Number(bar.closest('.gantt').dataset.px)};
});
window.addEventListener('pointermove',event => {
  if (!drag || drag.id !== event.pointerId || drag.cancelled) return;
  if (!drag.bar.isConnected) return cancelDrag();
  const distance = event.clientX - drag.start;
  if (Math.abs(distance) < 5 && !drag.moved) return;
  if (!drag.moved) {
    drag.bar.setPointerCapture(event.pointerId);
    drag.bar.classList.add('dragging');
    drag.bar.removeAttribute('title');
    drag.tip = document.createElement('div');
    drag.tip.className = 'schedule-preview';
    drag.tip.setAttribute('aria-hidden','true');
    document.body.append(drag.tip);
    drag.moved = true;
  }
  const days = Math.sign(distance) * Math.round(Math.abs(distance) / drag.px);
  if (drag.delta!==days || !drag.tip.textContent) {
    drag.delta = days;
    const dates = shiftedDates(drag.task,days);
    drag.bar.style.translate = (dates ? days * drag.px : 0)+'px';
    const label = days ? (days>0?'推迟 ':'提前 ') + Math.abs(days) + ' 天' : '原排期';
    drag.tip.textContent = dates ? label+' · '+dates.start+(dates.due===dates.start?'':' 至 '+dates.due) : '日期超出范围';
    drag.width = drag.tip.offsetWidth;
    drag.height = drag.tip.offsetHeight;
  }
  drag.tip.style.left = Math.max(10,Math.min(event.clientX-drag.width/2,innerWidth-drag.width-10)) + 'px';
  drag.tip.style.top = Math.max(8,event.clientY-drag.height-22) + 'px';
});
async function finishDrag(event) {
  if (!drag || drag.id !== event.pointerId) return;
  const {bar,delta,moved,cancelled,task} = drag;
  cancelDrag();
  if (!moved && !cancelled) return;
  // Suppress the synthetic click after a drag without re-rendering a cancelled gesture.
  const stop = click=>click.stopPropagation();
  bar.addEventListener('click',stop,{once:true});
  setTimeout(()=>bar.removeEventListener('click',stop),0);
  if (event.type==='pointercancel' || cancelled || !delta || !bar.isConnected) return;
  const patch = shiftedDates(task,delta);
  if (!patch) return toast('日期超出范围，已保留原排期。');
  if (await quickEdit('tasks',task.id,patch,recordNumber('tasks',task)+' 已'+(delta>0?'推迟 ':'提前 ')+Math.abs(delta)+' 天')) redrawRecords();
}
window.addEventListener('pointerup',finishDrag);
window.addEventListener('pointercancel',finishDrag);
window.addEventListener('blur',cancelDrag);
let pendingSync = false;
const syncNotice = '另一个窗口已更新项目。请先复制当前修改，关闭窗口内的表单后将同步最新数据。';
function synchronize() {
  let raw;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (raw === storedValue) return;
    if (raw===null) {
      storedValue = null;
      damagedOriginal = null;
      storageWarning = protectedExample ? '本地数据已清除。当前为只读示例，请重新加载或恢复备份。' :
        '本地数据已从其他窗口清除，请导出当前副本或重新加载。';
    } else {
      const next=ProjectAccess.read().workspace;
      if(!next)throw Error('工作区格式异常');
      state=next;
      storedValue = raw;
      storageWarning = '';
      damagedOriginal = null;
      protectedExample = false;
      filters = {};
    }
  } catch {
    if (typeof raw==='string') damagedOriginal = storedValue = raw;
    storageWarning = protectedExample ? '无法读取最新数据。正在显示只读示例，请在数据管理中恢复备份。' :
      '无法读取其他窗口的更改。已保护当前副本，请先导出备份。';
  }
  if (dialog.open) dialog.close();
  render();
  toast(storageWarning || '已同步其他标签页的更改');
}
function showSyncWarning() {
  const editor = dialog.querySelector('form');
  if (!editor) return;
  if (!dialog.querySelector('.sync-warning')) {
    const note = document.createElement('p');
    note.className = 'sync-warning';
    note.setAttribute('role','alert');
    note.textContent = syncNotice;
    dialog.querySelector('.dialog-head').after(note);
  }
  editor.querySelectorAll('[type=submit]').forEach(el=>el.disabled=true);
}
window.addEventListener('storage',event => {
  if (event.key === APPEARANCE_KEY || event.key === null) {
    appearance = readAppearance();
    refreshAppearance();
  }
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  if (dialog.open && dialog.querySelector('form')) {
    pendingSync = true;
    showSyncWarning();
    return;
  }
  synchronize();
});
let lastDay = today();
dialog.addEventListener('close',()=>{
  if (dialog.open) return;
  if (discardEdits.open) discardEdits.close();
  dialog.replaceChildren();
  if (pendingSync) {
    pendingSync = false;
    synchronize();
  }
  restoreEditorFocus();
});
function refreshDay() {
  if (!dialog.open && !drag && !document.hidden && lastDay !== today()) {
    lastDay = today();
    calendarOffset = 0;
    render();
  }
}
window.addEventListener('focus',refreshDay);
setInterval(refreshDay,60000);
systemTheme?.addEventListener('change',()=>{
  if (appearance.mode==='system') refreshAppearance();
});
setupHelp();
refreshAppearance();
syncRoute();
if(typeof AgentHosting!=='undefined')AgentHosting.start();
if(typeof ProjectStudio!=='undefined')ProjectStudio.init();
if (storageWarning) toast(storageWarning);


