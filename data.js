'use strict';
/**
 * 《留白》卡牌数据（网页版）
 * 与《留白_全卡牌设计.md》/《留白_卡牌总表.xlsx》一致；个别卡面为适配线上做了电子化改写（见 README「电子版裁定」）。
 */

const DOMAINS = ['career', 'relation', 'creation', 'public'];
const DOMAIN_NAMES = { career: '事业', relation: '关系', creation: '创作', public: '公共' };

const ROLES = [
  { id: 'linwan', name: '林晚', title: '独立书店店主', ability: '慢：每轮第一次留白，额外 +1 人味。', play: '慢节奏 · 留白流' },
  { id: 'chenmo', name: '陈默', title: '外卖骑手', ability: '抗算法：每轮第一次 AI 代做，可弃 1 关系抵消人性损失。', play: '想用 AI，但不想被吞噬' },
  { id: 'surui', name: '苏芮', title: '插画师', ability: '手作：亲自完成创作任务，额外 +1 人味。', play: '创作流 · 冲高分' },
  { id: 'zhouming', name: '周明', title: '大学老师', ability: '提问：每轮开始可查看下一张潮汐卡。', play: '规划型 · 提前知道潮水' },
  { id: 'akai', name: '阿凯', title: '大学生', ability: '开黑：每轮第一次连接，双方额外 +1 关系。', play: '社交型 · 用关系养全桌' },
  { id: 'wangayi', name: '王阿姨', title: '社区食堂厨师', ability: '热饭：每轮结束，可让一名玩家恢复 1 人性（不超过 6）。', play: '支援型 · 让别人的“人”不熄火' },
];
const ROLE_BY_ID = Object.fromEntries(ROLES.map(r => [r.id, r]));

const PLATFORMS = [
  { id: 'miaohui', name: '「秒回」', tag: '效率平台', lure: '每轮第一次 AI 代做不消耗行动。', cost: '该次额外 +1 AI 潮（计入该任务所属领域）。' },
  { id: 'banban', name: '「伴伴」', tag: '情感平台', lure: '花 1 行动让 AI 陪伴，恢复 1 人性。', cost: '关系领域 +1 AI；本轮不能使用“连接”。' },
  { id: 'linggan', name: '「灵感」', tag: '创作平台', lure: 'AI 代做创作任务，额外 +1 人味。', cost: '每次使用，创作领域额外 +1 AI。' },
  { id: 'shouhu', name: '「守护」', tag: '监控平台', lure: '每轮可查看下一张潮汐卡。', cost: '每次查看，人类浓度 -1。' },
  { id: 'minyi', name: '「民意」', tag: '公共平台', lure: '事件投票时，可让 AI 替你投票。', cost: '若使用，本轮你的亲自任务 -1 人味。' },
  { id: 'quanmin', name: '「全民」', tag: '开源平台', lure: '所有玩家每轮 +1 关系。', cost: '每轮额外 +1 AI 潮（计入关系领域）。' },
];
const PLATFORM_BY_ID = Object.fromEntries(PLATFORMS.map(p => [p.id, p]));

const TIERS = {
  small: {
    name: '小事', key: 'small',
    self: { actions: 1, relations: 0, flavor: 2, humanity: 0, concentration: 0 },
    ai: { actions: 1, flavor: 1, ai: 1, humanity: 1 },
  },
  normal: {
    name: '正事', key: 'normal',
    self: { actions: 2, relations: 1, flavor: 3, humanity: 1, concentration: 0 },
    ai: { actions: 1, flavor: 1, ai: 1, humanity: 1 },
  },
  big: {
    name: '大事', key: 'big',
    self: { actions: 3, relations: 2, flavor: 5, humanity: 2, concentration: 1 },
    ai: { actions: 2, flavor: 2, ai: 2, humanity: 2 },
  },
};
// human cost (AI 代做) 以正数保存：1 / 1 / 2

function mkTask(id, domain, tier, name, flavor, mods = {}) {
  const base = TIERS[tier];
  return {
    id, domain, domainName: DOMAIN_NAMES[domain], tier, tierName: base.name,
    name, flavor,
    self: { ...base.self, ...(mods.self || {}) },
    ai: { ...base.ai, ...(mods.ai || {}) },
  };
}

const TASKS = [
  // ── 事业 ──
  mkTask('事·小01', 'career', 'small', '关掉提示音', '三小时，只做一件事。'),
  mkTask('事·小02', 'career', 'small', '拒绝一次 AI 替你汇报', '“这次的数，是我自己算的。”'),
  mkTask('事·小03', 'career', 'small', '手写一份工作笔记', '字丑没关系，是你的字。'),
  mkTask('事·正01', 'career', 'normal', '不靠 AI 完成一份方案', '慢两天，但每一页都说得出口。'),
  mkTask('事·正02', 'career', 'normal', '把一次错误如实上报', '没有人替你背，也没有 AI 替你圆。'),
  mkTask('事·正03', 'career', 'normal', '带一个新人做完一件小事', '你教的不只是流程。', { self: { flavor: 4 } }),
  mkTask('事·大01', 'career', 'big', '学会一项 AI 不会的手艺', '手心会脏，成绩不会。'),
  mkTask('事·大02', 'career', 'big', '把一次决定权交回自己', '算法给了三个选项，你选了第四个。'),
  mkTask('事·大03', 'career', 'big', '做成一件署自己名字的作品', '名字很短，但得是你的。'),
  // ── 关系 ──
  mkTask('关·小01', 'relation', 'small', '给朋友发一条语音', '声音里能听出你今天累不累。'),
  mkTask('关·小02', 'relation', 'small', '吃饭时把手机扣过去', '一张桌子，六只眼睛。'),
  mkTask('关·小03', 'relation', 'small', '问一句“你最近怎么样”', '然后等他把话说完。'),
  mkTask('关·正01', 'relation', 'normal', '给重要的人写一封信', '手写。寄不寄都算。'),
  mkTask('关·正02', 'relation', 'normal', '陪家人吃一顿很慢的饭', '两个小时，只吃了一碗面。'),
  mkTask('关·正03', 'relation', 'normal', '和一个很久没说话的人和好', '第一句话最难。'),
  mkTask('关·大01', 'relation', 'big', '陪家人完成一次长途旅行', '路上吵了三次，回来都记得。'),
  mkTask('关·大02', 'relation', 'big', '照顾一个人一整个季节', '端水、挂号、陪着等结果。'),
  mkTask('关·大03', 'relation', 'big', '办一场只请真朋友的聚会', '不许转发，不许拍照。', { self: { flavor: 6 } }),
  // ── 创作 ──
  mkTask('创·小01', 'creation', 'small', '写一首只给自己看的诗', '不用押韵，不用给人看。'),
  mkTask('创·小02', 'creation', 'small', '手写一张便签贴在冰箱上', '字是弯的，因为是手。'),
  mkTask('创·小03', 'creation', 'small', '给朋友画一张很丑的涂鸦', '丑是它的署名。'),
  mkTask('创·正01', 'creation', 'normal', '完成一幅不完美的画', '那道画歪的线，是你的签名。'),
  mkTask('创·正02', 'creation', 'normal', '凭记忆做一道家里的菜', '咸了一点，像小时候。'),
  mkTask('创·正03', 'creation', 'normal', '抄一遍你最喜欢的诗', '笔尖比屏幕慢。'),
  mkTask('创·大01', 'creation', 'big', '做一件无用但快乐的东西', '没人要，但你想要。'),
  mkTask('创·大02', 'creation', 'big', '办一场只来七个人的小展', '七个人里有一个看懂了。'),
  mkTask('创·大03', 'creation', 'big', '从零学会一样乐器并弹给人听', '弹错了，但没停。'),
  // ── 公共 ──
  mkTask('公·小01', 'public', 'small', '在会议上说一次真话', '说的时候手心出汗。'),
  mkTask('公·小02', 'public', 'small', '认真回一条陌生人的消息', '没有人给他点赞。'),
  mkTask('公·小03', 'public', 'small', '对一件小事说“谢谢”', '当面对那个扫地的人说。'),
  mkTask('公·正01', 'public', 'normal', '为一件小事公开发声', '用你的真名。', { ai: { ai: 2 } }),
  mkTask('公·正02', 'public', 'normal', '参加一次线下讨论', '现场没有撤回键。'),
  mkTask('公·正03', 'public', 'normal', '把一件被忽略的事说给十个人听', '十个人里有人又说了给十个人。', { self: { flavor: 4 } }),
  mkTask('公·大01', 'public', 'big', '组织一次线下讨论', '找场地、摆椅子、等人来。'),
  mkTask('公·大02', 'public', 'big', '为一条街做一件小事', '没人颁奖，路灯会亮。'),
  mkTask('公·大03', 'public', 'big', '替一群不会说话的人说话', '他们的名字你都不知道。'),
];
const TASK_BY_ID = Object.fromEntries(TASKS.map(t => [t.id, t]));

const BOTTOMLINES = [
  { id: 'bl01', name: '字得是我自己写的', domain: 'career', motto: '报告可以有模板，落款不行。', trigger: '“这份东西我也签了名。”' },
  { id: 'bl02', name: '话得是我自己说的', domain: 'career', motto: '汇报可以带稿，观点不行。', trigger: '“我说得很流利，但没有一句是我的。”' },
  { id: 'bl03', name: '错得是我自己认的', domain: 'career', motto: '锅可以背，但不能由 AI 背。', trigger: '“我把责任外包出去了。”' },
  { id: 'bl04', name: '信得是我自己写的', domain: 'relation', motto: '一句错话，也是我想说的。', trigger: '“那封信很得体，只是不像我。”' },
  { id: 'bl05', name: '饭得是我自己陪的', domain: 'relation', motto: '陪伴不能按小时购买。', trigger: '“他以为我在，其实我在处理别的。”' },
  { id: 'bl06', name: '脆弱不能外包', domain: 'relation', motto: '道歉、认错、说想念，都得自己开口。', trigger: '“我让 AI 替我说了对不起。”' },
  { id: 'bl07', name: '画得是我自己画的', domain: 'creation', motto: '难看是我的权利。', trigger: '“那张图很好看，但不是从我手里出来的。”' },
  { id: 'bl08', name: '我不改我的口音', domain: 'creation', motto: '声音里的土气是我的出生地。', trigger: '“我把自己的声音调成了标准件。”' },
  { id: 'bl09', name: '我不用别人的故事', domain: 'creation', motto: '生成的和经历的，不是一回事。', trigger: '“我把别人的一生拿去当了素材。”' },
  { id: 'bl10', name: '我得自己判断', domain: 'public', motto: '结论可以错，过程不能借。', trigger: '“我转发了，却没读完。”' },
  { id: 'bl11', name: '我得自己到场', domain: 'public', motto: '有些事必须有人真的站在那里。', trigger: '“现场很空，只有算法在说话。”' },
  { id: 'bl12', name: '我得自己说', domain: 'public', motto: '话可以被反驳，不能被代说。', trigger: '“我的观点是平台替我选的。”' },
];
const BOTTOMLINE_BY_ID = Object.fromEntries(BOTTOMLINES.map(b => [b.id, b]));

// ── 时代事件：前 6 张为公共投票，后 18 张为日常 ──
const EVENTS = [
  { id: 'ev01', title: '全托管人生', kind: 'public', scene: '平台宣布：你的人生，可以全包。',
    optionA: '接入：所有玩家 +1 关系；关系 AI +2。', optionB: '拒绝：所有玩家 -1 关系；人类浓度 +1。' },
  { id: 'ev02', title: '算法裁员', kind: 'public', scene: 'HR 的系统说，有些人“不再必要”。',
    optionA: '信算法：本局在事业领域做过 AI 代做的玩家 -1 人性；人类浓度 -1。', optionB: '信人：事业 AI -1；所有玩家 -1 人味。' },
  { id: 'ev03', title: '深伪视频', kind: 'public', scene: '一段没有发生过的视频，正在被转发。',
    optionA: '严管：公共 AI -1；所有玩家 -1 人味。', optionB: '自由：公共 AI +1；所有玩家 +1 人味。' },
  { id: 'ev04', title: 'AI 伴侣合法化', kind: 'public', scene: '它记得你所有纪念日，而且不会累。',
    optionA: '登记：所有玩家恢复 1 人性；关系 AI +2。', optionB: '不登记：所有玩家 +1 关系；人类浓度 +1。' },
  { id: 'ev05', title: '创作者署名法案', kind: 'public', scene: '每一张图、每一段文字，都要标明“谁”做的。',
    optionA: '强制标注：创作 AI +1；所有玩家 -1 人味。', optionB: '自愿标注：创作 AI -1；亲自完成过创作任务的玩家 +1 人味。' },
  { id: 'ev06', title: '城市熄灯一小时', kind: 'public', scene: '全市断电一小时，什么也做不了。',
    optionA: '参加：本轮各领域 AI 不再增加；所有玩家 -1 人味。', optionB: '不参加：人类浓度 -1；所有玩家 +1 关系。' },

  { id: 'ev07', title: 'AI 伴侣', kind: 'daily', scene: '它比任何人都更有耐心。',
    text: '每名玩家二选一：接受陪伴（恢复 1 人性，关系 AI +1）；或保持距离（+1 关系，人类浓度 +1）。' },
  { id: 'ev08', title: '平台崩塌', kind: 'daily', scene: '一条推送之后，所有人同时打不开它。',
    text: '若 AI 总值 ≥12，抽 1 张反噬卡；否则所有玩家 +1 关系。' },
  { id: 'ev09', title: '最后一封手写信', kind: 'daily', scene: '邮局宣布：明天起只收电子件。',
    text: '完成过“关系”亲自任务的玩家 +1 人性；其他人 -1 人性。' },
  { id: 'ev10', title: '毕业典礼', kind: 'daily', scene: '校长念了四年的稿子，今天由 AI 写。',
    text: '若无人抗议，所有玩家 -1 人味；若有人站出来抗议：抗议者 +1 人性，公共 AI -1。' },
  { id: 'ev11', title: '祖母的菜谱', kind: 'daily', scene: '有人把它输进了模型，从此人人做得出，没人做得好。',
    text: '创作 AI +1；亲自完成过创作任务的玩家 +1 人味。' },
  { id: 'ev12', title: '外卖超时', kind: 'daily', scene: '骑手在楼下等了八分钟。',
    text: '每名玩家二选一：写一条好评（+1 关系）；或点“催单”（事业 AI +1）。' },
  { id: 'ev13', title: '同学的婚礼', kind: 'daily', scene: '伴郎正在念 AI 写的祝词，念得很顺。',
    text: '每名玩家 -1 关系或 -1 人性（自选其一）。' },
  { id: 'ev14', title: '养老院的探视日', kind: 'daily', scene: '有人来了，坐着的是平板。',
    text: '关系 AI +1；首玩家指定一名玩家 +1 人性。' },
  { id: 'ev15', title: '热搜第一', kind: 'daily', scene: '今天全城在讨论同一件小事。',
    text: '公共 AI +1；亲自完成过公共任务的玩家 +1 人味，否则 -1 人味。' },
  { id: 'ev16', title: '手写招牌', kind: 'daily', scene: '老板坚持不用打印体，生意反而好了。',
    text: '所有玩家 +1 人味；创作 AI -1。' },
  { id: 'ev17', title: '比赛判罚', kind: 'daily', scene: '裁判是模型，它不会错，也不会道歉。',
    text: '事业 AI +1；每名玩家可弃 1 关系申诉：只要有人申诉，本次事业 AI 不增加。' },
  { id: 'ev18', title: '数字遗产', kind: 'daily', scene: '有人去世了，他的账号还在回消息。',
    text: '关系 AI +1；所有玩家 -1 人性；人类浓度 +1。' },
  { id: 'ev19', title: '校园讲座', kind: 'daily', scene: '主讲人是 AI，会场坐满了人。',
    text: '公共 AI +1；亲自完成过公共任务的玩家 +1 关系。' },
  { id: 'ev20', title: '暴雨夜', kind: 'daily', scene: '全城断电断网，人们走出门互相问路。',
    text: '所有领域 AI -1；所有玩家 +1 关系；人性最低的玩家 +1 人性（并列都算）。' },
  { id: 'ev21', title: '一次误会', kind: 'daily', scene: '你发的那句话，被人误解并截图了。',
    text: '每名玩家二选一：花 1 关系当面解释（人性 +1）；或沉默（人性 -1）。' },
  { id: 'ev22', title: 'AI 客服', kind: 'daily', scene: '你说了七遍“我要人工”。',
    text: '公共 AI +1；若全体同意等待人工：每人下轮 -1 行动，并 +1 人性。' },
  { id: 'ev23', title: '无手机露营', kind: 'daily', scene: '一群人两天没有信号，回来晒黑了。',
    text: '自选是否参加：参加者 +1 人性、+1 留白标记；不参加者 +1 关系，关系 AI +1。' },
  { id: 'ev24', title: '最后一班公交', kind: 'daily', scene: '司机记得你的名字。',
    text: '所有玩家 +1 人味；人类浓度 +1；公共 AI -1。' },
];
const EVENT_BY_ID = Object.fromEntries(EVENTS.map(e => [e.id, e]));

const TIDES = [
  { id: 't01', title: '又一轮融资', domains: ['career', 'public'], text: '钱多到必须找地方花。' },
  { id: 't02', title: '孤独经济', domains: ['relation', 'creation'], text: '一个人吃饭，一个人被陪伴。' },
  { id: 't03', title: '监管草案', domains: ['public', 'career'], text: '先写规则，再谈对错。' },
  { id: 't04', title: '免费额度翻倍', domains: ['career', 'creation'], text: '不要钱，只要你用。' },
  { id: 't05', title: '开学季', domains: ['creation', 'public'], text: '论文、作业、发言稿，全都有人代笔。' },
  { id: 't06', title: '情感陪伴订阅', domains: ['relation', 'public'], text: '包月，随时在线，绝不生气。' },
  { id: 't07', title: '算法优化提案', domains: ['career', 'public'], text: '效率提升 12%，人员减少 8%。' },
  { id: 't08', title: '生成艺术展', domains: ['creation', 'relation'], text: '一万张画，一个作者署名：系统。' },
  { id: 't09', title: '城市大脑上线', domains: ['public', 'career'], text: '红灯时长由它决定，包括你的人生。' },
  { id: 't10', title: '生日提醒服务', domains: ['relation', 'career'], text: '它替你记得，也替你问候。' },
  { id: 't11', title: '肉身不必要', domains: ['relation', 'creation'], text: '会议、拥抱、握手，都可以远程。' },
  { id: 't12', title: '最后一公里', domains: ['career', 'relation'], text: '骑手、护工、店员，正在被“优化”。' },
];
const TIDE_BY_ID = Object.fromEntries(TIDES.map(t => [t.id, t]));

const BACKLASHES = [
  { id: 'b01', title: '监管重锤', text: '一份文件，一次约谈。', effect: '移除 AI 最多领域中的 2 个 AI；所有玩家 -1 关系。' },
  { id: 'b02', title: '平台宕机', text: '三小时，全城打不开。', effect: '所有领域 -1 AI；所有玩家 -1 人性；人类浓度 +1。' },
  { id: 'b03', title: 'AI 寒冬', text: '投资人不谈了，模型停更了。', effect: '所有领域 -2 AI；所有玩家 -1 人性；本局剩余时间 AI 代做人味 -1。' },
  { id: 'b04', title: '数据泄露', text: '你的对话记录出现在别人手里。', effect: '所有玩家弃 1 关系；关系 AI +1；人类浓度 -1。' },
  { id: 'b05', title: '舆论反转', text: '昨天它是救世主，今天它是祸根。', effect: '所有玩家 -1 人味；公共 AI -1；人类浓度 +1。' },
  { id: 'b06', title: '大停电', text: '全城停电 48 小时。', effect: '所有领域 -3 AI；所有玩家 -1 人性；人类浓度 +2。' },
];
const BACKLASH_BY_ID = Object.fromEntries(BACKLASHES.map(b => [b.id, b]));

const ENDINGS = {
  '文明之光': '城市保住了人的温度；这一局会被记住。',
  '潮水退去': '你们活下来了，但有些东西永远变了。',
  '湿透的城市': '城市还在运转，但人已经学会不再需要彼此。',
  '空心之城': '有人赢了，但这座城已经不再生产“人”。',
  '全体失败': 'AI 接管了生活，人类浓度归零。',
  '全体失语': '没有人被消灭，但也没有人还在说话。',
};

const PHASE_LABELS = {
  draft: '择题', event: '时代事件', tide: 'AI 潮涨', action: '玩家行动',
  settlement: '结算', roundEnd: '轮末', ended: '终局',
};

function endingForScored(concentration) {
  if (concentration >= 9) return { title: '文明之光', desc: ENDINGS['文明之光'] };
  if (concentration >= 6) return { title: '潮水退去', desc: ENDINGS['潮水退去'] };
  if (concentration >= 3) return { title: '湿透的城市', desc: ENDINGS['湿透的城市'] };
  if (concentration >= 1) return { title: '空心之城', desc: ENDINGS['空心之城'] };
  return { title: '全体失败', desc: ENDINGS['全体失败'] };
}

module.exports = {
  DOMAINS, DOMAIN_NAMES, ROLES, ROLE_BY_ID, PLATFORMS, PLATFORM_BY_ID,
  TIERS, TASKS, TASK_BY_ID, BOTTOMLINES, BOTTOMLINE_BY_ID,
  EVENTS, EVENT_BY_ID, TIDES, TIDE_BY_ID, BACKLASHES, BACKLASH_BY_ID,
  ENDINGS, PHASE_LABELS, endingForScored,
};
