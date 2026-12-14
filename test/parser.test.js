// 离线单测:不碰浏览器,只验提示词转换与工具调用解析
// 运行:node test/parser.test.js
const assert = require('assert');
const { messagesToPrompt, parseResponse } = require('../lib/prompt');
const { looksLikeFalseFinish } = require('../lib/prompt');
const { shouldNudge } = require('../lib/nudge');

let pass = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}

const TOOLS = [
  { type: 'function', function: { name: 'Read', description: '读文件', parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] } } },
  { type: 'function', function: { name: 'Bash', description: '执行命令', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
  { type: 'function', function: { name: 'Write', description: '写文件', parameters: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] } } },
];
const NAMES = new Set(TOOLS.map((t) => t.function.name));

console.log('提示词构建');

ok('带工具时注入函数清单与输出格式', () => {
  const p = messagesToPrompt([{ role: 'user', content: '看看 a.txt' }], TOOLS, {});
  assert(p.includes('函数调用格式转换'));
  assert(p.includes('- Read('));
  assert(p.includes('{"name":"函数名","arguments":{参数对象}}'));
});

ok('任务锚点原文常驻', () => {
  const p = messagesToPrompt([
    { role: 'user', content: '把项目打包成 zip 放到桌面' },
    { role: 'assistant', content: '好的' },
    { role: 'user', content: '继续' },
  ], TOOLS, {});
  assert(p.includes('本次任务锚点'));
  assert(p.includes('把项目打包成 zip 放到桌面'));
});

ok('超长历史被压缩且带步骤摘要', () => {
  const msgs = [{ role: 'user', content: '任务目标' }];
  for (let i = 0; i < 60; i++) {
    msgs.push({ role: 'assistant', content: '', tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'Read', arguments: '{"file_path":"f' + i + '.js"}' } }] });
    msgs.push({ role: 'tool', tool_call_id: 'c' + i, content: 'x'.repeat(3000) });
  }
  const p = messagesToPrompt(msgs, TOOLS, {});
  assert(p.length <= 20000, '提示词过长: ' + p.length);
  assert(p.includes('已省略'));
  assert(p.includes('已执行步骤摘要'));
});

ok('无工具时保留 system 指令', () => {
  const p = messagesToPrompt([
    { role: 'system', content: '你是一个严谨的助手' },
    { role: 'user', content: '你好' },
  ], null, {});
  assert(p.includes('你是一个严谨的助手'));
  assert(p.includes('系统指令'));
});

console.log('\n工具调用解析');

ok('解析单个函数调用', () => {
  const r = parseResponse('{"name":"Read","arguments":{"file_path":"C:/a.txt"}}', TOOLS);
  assert.strictEqual(r.type, 'tool_calls');
  assert.strictEqual(r.tool_calls[0].function.name, 'Read');
  assert.deepStrictEqual(JSON.parse(r.tool_calls[0].function.arguments), { file_path: 'C:/a.txt' });
});

ok('解析多函数调用', () => {
  const txt = '{"tool_calls":[{"name":"Read","arguments":{"file_path":"a"}},{"name":"Bash","arguments":{"command":"ls"}}]}';
  const r = parseResponse(txt, TOOLS);
  assert.strictEqual(r.tool_calls.length, 2);
  assert.strictEqual(r.tool_calls[1].function.name, 'Bash');
});

ok('容忍代码块包裹', () => {
  const r = parseResponse('```json\n{"name":"Bash","arguments":{"command":"pwd"}}\n```', TOOLS);
  assert.strictEqual(r.type, 'tool_calls');
});

ok('Windows 路径反斜杠被修复', () => {
  const r = parseResponse('{"name":"Read","arguments":{"file_path":"C:\\Users\\a.txt"}}', TOOLS);
  assert.strictEqual(r.type, 'tool_calls');
});

ok('普通散文当作文本返回', () => {
  const r = parseResponse('这是直接给出的答案。', TOOLS);
  assert.strictEqual(r.type, 'text');
  assert.strictEqual(r.text, '这是直接给出的答案。');
});

ok('编造的函数名不会以 JSON 形式吐给用户', () => {
  const r = parseResponse('{"name":"NotARealTool","arguments":{}}', TOOLS);
  assert.strictEqual(r.type, 'text');
  assert(!r.text.trim().startsWith('{'));
});

console.log('\n伪收尾识别');

ok('"请告诉我下一步"算伪收尾', () => {
  assert.strictEqual(looksLikeFalseFinish('我已查看主要文件，请告诉我下一步。'), true);
});

ok('真正交付不算伪收尾', () => {
  assert.strictEqual(looksLikeFalseFinish('已写入 C:/a/b.js，并已推送。'), false);
});

ok('长文多半是真交付', () => {
  assert.strictEqual(looksLikeFalseFinish('内容'.repeat(900)), false);
});

ok('无工具请求不触发续跑', () => {
  assert.strictEqual(shouldNudge({ hasTools: false, text: '请告诉我下一步', rounds: 0, maxRounds: 1, elapsedMs: 0, budgetMs: 1e9 }), false);
});

ok('超预算不触发续跑', () => {
  assert.strictEqual(shouldNudge({ hasTools: true, text: '请告诉我下一步', rounds: 0, maxRounds: 1, elapsedMs: 999, budgetMs: 100 }), false);
});

console.log('\n' + (process.exitCode ? '有失败用例' : `全部通过 (${pass} 项)`));
