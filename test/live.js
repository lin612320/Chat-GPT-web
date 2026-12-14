// 实连自测:直接打本地 API,验一轮真实对话 + 一次工具调用
// 用法:
//   node test/live.js                      默认测 http://127.0.0.1:8318
//   node test/live.js http://127.0.0.1:8318 chatgpt-guest
const BASE = process.argv[2] || 'http://127.0.0.1:8318';
const MODEL = process.argv[3] || 'chatgpt-web';

async function post(body) {
  const t = Date.now();
  const res = await fetch(BASE + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, ms: Date.now() - t };
}

(async () => {
  console.log('目标:', BASE, '模型:', MODEL);

  const h = await fetch(BASE + '/health').then((r) => r.json()).catch((e) => ({ error: e.message }));
  console.log('\n[health]', JSON.stringify(h.lanes || h, null, 1).slice(0, 600));

  console.log('\n[1] 纯文本对话 ...');
  const r1 = await post({
    model: MODEL,
    messages: [{ role: 'user', content: '用一句话说明你是什么模型，不超过 30 字。' }],
  });
  console.log(`  HTTP ${r1.status}  ${r1.ms}ms`);
  try {
    const j = JSON.parse(r1.text);
    const c = j.choices && j.choices[0] && j.choices[0].message.content;
    console.log('  回复:', (c || '').slice(0, 200));
  } catch (_) { console.log('  原始响应:', r1.text.slice(0, 300)); }

  console.log('\n[2] 工具调用 ...');
  const r2 = await post({
    model: MODEL,
    messages: [{ role: 'user', content: '读取文件 C:/tmp/a.txt' }],
    tools: [{
      type: 'function',
      function: {
        name: 'Read',
        description: '读取本地文件',
        parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
      },
    }],
  });
  console.log(`  HTTP ${r2.status}  ${r2.ms}ms`);
  try {
    const j = JSON.parse(r2.text);
    const m = j.choices && j.choices[0] && j.choices[0].message;
    console.log('  finish_reason:', j.choices[0].finish_reason);
    console.log('  tool_calls:', JSON.stringify(m && m.tool_calls || null).slice(0, 300));
  } catch (_) { console.log('  原始响应:', r2.text.slice(0, 300)); }

  console.log('\n[3] 流式 ...');
  const t = Date.now();
  const res = await fetch(BASE + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, stream: true, messages: [{ role: 'user', content: '数到三，只输出数字' }] }),
  });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let chunks = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    chunks++;
    if (buf.includes('[DONE]')) break;
  }
  console.log(`  ${Date.now() - t}ms, 收到 ${chunks} 个数据块, 是否含 [DONE]: ${buf.includes('[DONE]')}`);
  const deltas = [...buf.matchAll(/"content":"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('');
  console.log('  拼出的文本:', deltas.slice(0, 120));
})();
