// ChatGPTEngine - 通过 CDP 接管 Chrome,向网页版 ChatGPT(chatgpt.com)发送提示词并取回回复
//
// 与 gemini-web-api 的 engine 结构一致,区别全在"页面长什么样":
//   Gemini  用 Quill 编辑器(div.ql-editor),回复是 <model-response>
//   ChatGPT 用 ProseMirror(#prompt-textarea),回复是 [data-message-author-role="assistant"]
// 这个差别不小 —— ProseMirror 有自己的内部文档状态,直接改 textContent 不会同步,
// 按回车发出去还是空消息。所以填入策略必须是"真实输入事件"(CDP insertText)优先。
const { chromium } = require('playwright-core');
const path = require('path');

const DEFAULT_CDP = process.env.CHATGPT_CDP || 'http://127.0.0.1:9224';
const CHATGPT_URL = process.env.CHATGPT_URL || 'https://chatgpt.com/';

// 输入框。chatgpt.com 目前同时存在三代结构,必须全列上:
//   1) ProseMirror 的 contenteditable(#prompt-textarea)  —— 已登录主界面
//   2) textarea#prompt-textarea                          —— 老版本
//   3) textarea#mobile-composer-prompt                    —— 未登录落地页 / 新版轻量界面
const INPUT_SELECTORS = [
  'div#prompt-textarea[contenteditable="true"]',
  '#prompt-textarea',
  'div.ProseMirror[contenteditable="true"]',
  'textarea#mobile-composer-prompt',
  'textarea[name="prompt"]',
  'form div[contenteditable="true"]',
  'form textarea',
];
// 发送按钮:data-testid 是最稳的锚点;新版轻量界面没有 testid,只有 aria-label("发送消息"/"Send message")
const SEND_SELECTORS = [
  'button[data-testid="send-button"]',
  '#composer-submit-button',
  'button[aria-label="发送消息"]',
  'button[aria-label="Send message"]',
  'button[aria-label="Send prompt"]',
  'button[aria-label="发送提示"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="发送"]',
];
// 生成中:停止按钮。新版界面还可能把正在生成的消息容器标成 aria-busy=true
const STOP_SELECTORS = [
  'button[data-testid="stop-button"]',
  'button[aria-label="Stop streaming"]',
  'button[aria-label*="停止"]',
  'button[aria-label*="Stop" i]',
];
// 助手回复的容器。两代结构并存:
//   经典版 [data-message-author-role="assistant"](正文在 .markdown 里)
//   新版   [data-assistant-markdown-root](正文在容器自身)
const RESPONSE_SELECTORS = [
  '[data-message-author-role="assistant"]',
  '[data-assistant-markdown-root]',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 回复区里会混进纯 UI 文字(复制/重新生成/朗读…)。只在整段极短时才清理,避免误删正常回答。
const UI_LABELS = /^(复制|复制代码|重新生成|分享|朗读|赞|踩|编辑|更多|Copy|Copy code|Regenerate|Share|Read aloud|Good response|Bad response|Edit|More)$/i;
function cleanReplyText(text) {
  if (!text) return text;
  const compact = text.replace(/\s/g, '');
  if (compact.length > 24) return text;
  const kept = text.split('\n').map((l) => l.trim()).filter((l) => l && !UI_LABELS.test(l));
  return kept.join('\n');
}

// 去掉 "Thought for 12s" / "已思考 12 秒" 这类由推理摘要泄漏进来的首行。
// 它们不属于回答内容,混进正文会让宿主的解析层误判。
function stripThinkingHeader(text) {
  return String(text || '')
    .replace(/^(Thought for\s+[\w\s.]+|已思考\s*[\d.]+\s*秒|思考了\s*[\d.]+\s*秒|Thinking\.{0,3})\s*\n+/i, '')
    .trim();
}

class ChatGPTEngine {
  // opts.cdpUrl: 该实例接管的 Chrome 调试地址。
  // 多通道(已登录主号 / 未登录游客)靠这个参数区分,每个通道一份独立浏览器实例与串行队列。
  constructor(opts = {}) {
    this.cdpUrl = opts.cdpUrl || DEFAULT_CDP;
    this.label = opts.label || '';
    // profile:自举拉起浏览器时必须复用同一个用户数据目录。
    // 换 profile 等于换了一份没有登录态的浏览器 —— 端口通了但账号没登录。
    this.profile = opts.profile || null;
    this.startUrl = opts.startUrl || CHATGPT_URL;
    this.autoStartBrowser = opts.autoStartBrowser !== false;
    this.browser = null;
    this.page = null;
    this.sessions = new Map();
    // 串行队列,避免并发请求操作同一页面
    this.queue = Promise.resolve();
  }

  // 端口没开时自己拉一次浏览器再连。
  // 必须复用 this.profile,否则拉起的是空白 profile,登录态全丢。
  async _recoverBrowser() {
    if (!this.autoStartBrowser) return null;
    try {
      const { ensureChrome } = require('./selfsetup');
      const r = await ensureChrome({
        cdp: this.cdpUrl,
        cwd: path.join(__dirname, '..'),
        profile: this.profile || undefined,
        label: this.label,
        startUrl: this.startUrl,
      });
      if (!r.ok) {
        this.lastRecoverError = r.error || '浏览器拉起失败';
        return null;
      }
      await sleep(500);
      const b = await chromium.connectOverCDP(this.cdpUrl);
      this.lastRecoverError = null;
      return b;
    } catch (e) {
      this.lastRecoverError = e.message;
      return null;
    }
  }

  async connect() {
    if (this.page && !this.page.isClosed()) return this.page;
    try {
      this.browser = await chromium.connectOverCDP(this.cdpUrl);
    } catch (e) {
      const b = await this._recoverBrowser();
      if (!b) {
        const err = new Error(
          (this.label ? `【${this.label}】` : '') +
          `无法连接到 Chrome 调试端口 ${this.cdpUrl}。` +
          `自动拉起浏览器也没成功${this.lastRecoverError ? '(' + this.lastRecoverError + ')' : ''}。` +
          `请手动运行 start-all.bat,确认 Chrome 已用 --remote-debugging-port 启动并保持窗口开着。`
        );
        err.code = 'CDP_DOWN';
        throw err;
      }
      this.browser = b;
    }
    const ctx = this.browser.contexts()[0] || (await this.browser.newContext());
    let page = ctx.pages().find((p) => p.url().includes('chatgpt.com'));
    if (!page) {
      page = await ctx.newPage();
      await page.goto(this.startUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await sleep(2500);
    }
    this.page = page;
    return page;
  }

  // 开新对话。
  // 优先在 SPA 内部点"新聊天"(路由切换,实测 1~2 秒);
  // 整页 goto 虽然可靠,但 chatgpt.com 资源重、还挂着一堆长连接,
  // 实测 domcontentloaded 要 30 秒以上 —— 这一项占掉了单轮 80% 的时间。
  async startNewChat(page) {
    const atRoot = () => /^https:\/\/chatgpt\.com\/?(\?.*)?$/.test(page.url());
    if (atRoot()) return true;

    const newChatSelectors = [
      'a[data-testid="create-new-chat-button"]',
      'button[data-testid="create-new-chat-button"]',
      '#create-new-chat-button',
      'a[aria-label="新聊天"]',
      'a[aria-label="New chat"]',
    ];
    const waitRoot = async () => {
      for (let i = 0; i < 16; i++) {
        await sleep(150);
        if (atRoot()) return true;
        // 有些版本点完不换 URL,但对话已经清空(助手消息数归零)
        try {
          const n = await page.evaluate((sels) => {
            for (const s of sels) { const n = document.querySelectorAll(s).length; if (n) return n; }
            return 0;
          }, RESPONSE_SELECTORS);
          if (n === 0) return true;
        } catch (_) {}
      }
      return false;
    };

    for (const sel of newChatSelectors) {
      try {
        const loc = page.locator(sel).first();
        if ((await loc.count()) && (await loc.isVisible())) {
          await loc.evaluate((el) => el.click());
          return await waitRoot();   // 点成功了就不再试其它选择器
        }
      } catch (_) {}
    }
    // 选择器没命中就按文字找(中英文界面)
    try {
      const clicked = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('a,button'))
          .find((e) => /^(新聊天|新的聊天|New chat)$/i.test((e.innerText || '').trim()));
        if (!el) return false;
        el.click();
        return true;
      });
      if (clicked && (await waitRoot())) return true;
    } catch (_) {}

    // 兜底:整页重载。用 commit 而不是 domcontentloaded,
    // 让"页面已开始跳转"就返回,剩下的交给后面的 waitForSelector。
    try {
      await page.goto(this.startUrl, { waitUntil: 'commit', timeout: 45000 });
    } catch (_) {}
    return false;
  }

  // 始终开新对话。
  // 宿主是无状态调用(每次带完整历史),若复用同一对话,网页端上下文会无限增长,越用越慢直至卡死。
  async ensureFreshChat(sessionId) {
    const page = await this.connect();
    // 把标签页提到前台:后台标签会被 Chrome 降频,连加载都要多等几十秒
    await page.bringToFront().catch(() => {});
    await this.startNewChat(page);
    // 一次性联合匹配,不要按选择器逐个 waitForSelector ——
    // 那样每试一个就把超时等满(15s×3=45s),单轮时间就是这么被吃掉的。
    const combined = INPUT_SELECTORS.join(',');
    let ready = false;
    try {
      await page.waitForSelector(combined, { state: 'visible', timeout: 15000 });
      ready = true;
    } catch (_) { ready = false; }
    if (!ready) {
      // 页面还没渲染完:等一次 DOM 就绪再试,仍然不行就让上层报"找不到输入框"
      try {
        await page.waitForLoadState('domcontentloaded', { timeout: 8000 });
        await page.waitForSelector(combined, { state: 'visible', timeout: 10000 });
      } catch (_) {}
    }
    await sleep(150);
    if (!this.sessions.has(sessionId)) this.sessions.set(sessionId, { started: Date.now(), turns: 0 });
    this.sessions.get(sessionId).turns++;
    return page;
  }

  async firstVisible(page, selectors) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).last();
        if ((await loc.count()) && (await loc.isVisible())) return loc;
      } catch (_) {}
    }
    return null;
  }

  // 取所有助手回复的正文。
  // 只读正文容器而不是整条消息外壳:外壳里还塞着推理摘要、"正在搜索"状态、
  // 以及复制/重新生成这些按钮,整段 innerText 会把它们一起捞回来。
  async getResponses(page) {
    try {
      const texts = await page.evaluate((groups) => {
        for (const sel of groups) {
          const els = Array.from(document.querySelectorAll(sel));
          if (!els.length) continue;
          const out = [];
          els.forEach((el) => {
            const md = el.querySelector('.markdown') || el;
            const t = (md.innerText || '').trim();
            // 空串代表"这一轮还没吐出文字"(推理中/刚创建容器),过滤掉,
            // 否则调用方会把"容器已存在"误判成"回复已到达"
            if (t) out.push(t);
          });
          if (out.length) return out;
        }
        return [];
      }, RESPONSE_SELECTORS);
      return texts || [];
    } catch (_) {
      return [];
    }
  }

  async isStreaming(page) {
    for (const sel of STOP_SELECTORS) {
      try {
        const b = page.locator(sel);
        if ((await b.count()) && (await b.first().isVisible().catch(() => false))) return true;
      } catch (_) {}
    }
    try {
      return await page.evaluate(() => !!document.querySelector('[data-assistant-markdown-root][aria-busy="true"], div[aria-busy="true"] [data-assistant-markdown-root]'));
    } catch (_) {
      return false;
    }
  }

  async sendButtonReady(page) {
    for (const sel of SEND_SELECTORS) {
      try {
        const b = page.locator(sel).first();
        if (!(await b.count())) continue;
        const enabled = await b.evaluate((el) => !(el.disabled || el.getAttribute('aria-disabled') === 'true'));
        const visible = await b.isVisible().catch(() => false);
        return !!(enabled && visible);
      } catch (_) {}
    }
    return false;
  }

  // 是否已登录。未登录时页面右上角有 "Log in / 登录" 入口。
  async isLoggedIn(page) {
    try {
      return await page.evaluate(() => {
        if (document.querySelector('[data-testid="login-button"]')) return false;
        const labels = Array.from(document.querySelectorAll('button,a'))
          .map((e) => (e.textContent || '').trim().toLowerCase());
        if (labels.some((t) => t === 'log in' || t === '登录' || t === 'sign up' || t === '免费注册')) return false;
        return true;
      });
    } catch (_) {
      return false;
    }
  }

  // 附件是否处理完毕。
  // 判据不能是"页面上没有转圈":页面常驻无关动画。这里用两个真实信号:
  // 附件 chip 已出现(有移除按钮或有本地预览缩略图) 且 发送按钮可用。
  async attachmentReady(page) {
    try {
      return await page.evaluate(() => {
        const hasChip = Array.from(document.querySelectorAll('button'))
          .some((b) => /remove file|移除文件|移除附件|delete file/i.test(b.getAttribute('aria-label') || ''));
        const hasThumb = !!document.querySelector('form img[src^="blob:"], form img[src^="data:"]');
        if (!hasChip && !hasThumb) return false;
        const send = document.querySelector('button[data-testid="send-button"], #composer-submit-button, button[aria-label="发送消息"], button[aria-label="Send message"]');
        if (!send) return false;
        const disabled = send.disabled || send.getAttribute('aria-disabled') === 'true';
        return !disabled && send.getBoundingClientRect().width > 0;
      });
    } catch (_) {
      return false;
    }
  }

  // 上传本地图片到 ChatGPT 的文件输入框
  async uploadImages(page, files) {
    if (!files || !files.length) return 0;

    if (!(await this.isLoggedIn(page))) {
      const err = new Error('图片上传需要先在调试版 Chrome 中登录 ChatGPT 账号(未登录只能纯文本对话)');
      err.code = 'NEED_LOGIN';
      throw err;
    }

    let target = null;
    for (let i = 0; i < 12; i++) {
      const loc = page.locator('input[type="file"]').last();
      if (await loc.count()) { target = loc; break; }
      await sleep(250);
    }
    if (!target) throw new Error('页面上找不到文件上传输入框');
    await target.setInputFiles(files);

    // 附件处理期间输入框是锁死的,回车和点击都无效,必须等它处理完
    let idle = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      if (await this.attachmentReady(page)) return files.length;
      // 宽松兜底:发送按钮连续 6 次(3 秒)可用,认为附件已就绪
      if (await this.sendButtonReady(page)) { idle++; if (idle >= 6) return files.length; }
      else idle = 0;
    }
    const err = new Error('图片上传后一直未处理完成(附件卡在处理中)');
    err.code = 'UPLOAD_STUCK';
    throw err;
  }

  // 核心:发送提示词,返回 { text, imageUrls, timing, usage }
  // onDelta: 可选,收到网页端新增文本时回调(用于流式转发)
  // imagePaths: 可选,本地图片路径数组,发送前先上传
  async ask(prompt, sessionId = 'default', timeoutMs = 180000, onDelta = null, imagePaths = null) {
    const task = this.queue.then(() => this._ask(prompt, sessionId, timeoutMs, onDelta, imagePaths));
    this.queue = task.catch(() => {});
    return task;
  }

  // 关闭可能挡住输入的弹窗(公告、升级推荐等)
  async dismissOverlays(page) {
    try {
      await page.evaluate(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        // 只点带明确关闭语义的按钮,别乱点页面
        document.querySelectorAll('button[aria-label*="Close" i], button[aria-label*="关闭"]').forEach((b) => {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) b.click();
        });
      });
      await sleep(200);
    } catch (_) {}
  }

  async _ask(prompt, sessionId, timeoutMs, onDelta = null, imagePaths = null) {
    const tStart = Date.now();
    const page = await this.ensureFreshChat(sessionId);
    const tReady = Date.now() - tStart;
    await this.dismissOverlays(page);

    // 先传图再写提示词(与人工操作顺序一致)
    let uploaded = 0;
    if (imagePaths && imagePaths.length) {
      uploaded = await this.uploadImages(page, imagePaths);
    }
    const before = (await this.getResponses(page)).length;
    const tUploaded = Date.now();

    const input = await this.firstVisible(page, INPUT_SELECTORS);
    const tFound = Date.now();
    if (!input) {
      const err = new Error('找不到 ChatGPT 输入框,页面结构可能已改版(或未登录被重定向到登录页)');
      err.code = 'NO_INPUT';
      throw err;
    }

    // 直接用 JS 聚焦:Playwright 的 click() 要等元素"连续两帧稳定",
    // 在这种带过渡动画的页面上实测要 1~2 秒,而我们只需要焦点。
    try { await input.evaluate((el) => el.focus()); }
    catch (_) { await input.click({ timeout: 10000 }).catch(() => {}); }
    await sleep(120);
    const tClicked = Date.now();

    const promptLen = prompt.length;
    const verifyFilled = async () => {
      try {
        const got = await input.evaluate((el) => (el.innerText || el.value || el.textContent || '').length);
        if (got < promptLen * 0.9) return false;
      } catch (_) { return false; }
      // 填进去了发送按钮才会从禁用变可用;查不到按钮就交给 Enter 兜底
      for (const sel of SEND_SELECTORS) {
        try {
          const b = page.locator(sel).first();
          if (!(await b.count())) continue;
          const disabled = await b.evaluate((el) => el.disabled || el.getAttribute('aria-disabled') === 'true');
          return !disabled;
        } catch (_) {}
      }
      return true;
    };

    let filled = false;
    let fillPath = 'none';
    // 首选:CDP 真实输入事件。
    // ProseMirror 靠 beforeinput/input 维护内部文档,只有真实事件才能同步;
    // 一次性 insertText 比逐字 type 快两个数量级(2 万字符实测 <300ms)。
    try {
      await page.keyboard.insertText(prompt);
      await sleep(220);
      filled = await verifyFilled();
      if (filled) fillPath = 'insertText';
    } catch (_) { filled = false; }
    // 次选:Playwright 的 fill(contenteditable 会走 insertText 路径)
    if (!filled) {
      try {
        await input.fill(prompt);
        await sleep(200);
        filled = await verifyFilled();
        if (filled) fillPath = 'fill';
      } catch (_) { filled = false; }
    }
    // 兜底:逐字输入(慢但一定能同步)
    if (!filled) {
      try {
        await input.click({ timeout: 5000 }).catch(() => {});
        await input.type(prompt, { delay: 1 });
        fillPath = 'type';
      } catch (_) { fillPath = 'none'; }
    }
    await sleep(250);
    const tFilled = Date.now();

    const tSendFound = Date.now();
    const hasStarted = async () => {
      if (await this.isStreaming(page)) return true;
      return (await this.getResponses(page)).length > before;
    };

    // 发送:最多试 3 轮(附件刚处理完时按钮可能刚恢复,第一次点击偶发不生效)
    let started = false;
    for (let attempt = 0; attempt < 3 && !started; attempt++) {
      const sendBtn = await this.firstVisible(page, SEND_SELECTORS);
      if (sendBtn) {
        try { await sendBtn.evaluate((el) => el.click()); }
        catch (_) { await sendBtn.click().catch(() => {}); }
      }
      await sleep(700);
      started = await hasStarted();
      if (!started) {
        await page.keyboard.press('Enter').catch(() => {});
        await sleep(700);
        started = await hasStarted();
      }
    }
    if (!started) {
      // 没发出去:空消息 / 网络未就绪 / 触发风控。明确报错,别让宿主干等超时。
      const err = new Error('提示词已填入但没能发送出去(可能触发了网页端风控,或输入框状态异常)');
      err.code = 'SEND_FAILED';
      throw err;
    }

    const tSent = Date.now();
    this.lastTiming = {
      pageReadyMs: tReady,
      inputFindMs: tFound - tUploaded,
      uploadMs: tUploaded - tStart - tReady,
      clickMs: tClicked - tFound,
      fillMs: tFilled - tClicked,
      fillPath,
      sendBtnFindMs: tSendFound - tFilled,
      sendClickMs: tSent - tSendFound,
      genMs: 0,
      totalMs: 0,
    };

    let lastText = '';
    let stable = 0;
    // 增量推送:网页端逐字生成,把新增文本实时转给上游,
    // 避免宿主"空白等待几十秒后突然出现整段回答"。
    let lastEmitted = '';
    let jsonMode = false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(700);
      const replies = await this.getResponses(page);
      if (replies.length <= before) continue;
      const cur = replies[replies.length - 1] || '';

      if (onDelta && !jsonMode) {
        const head = cur.trimStart();
        // 工具调用必须是 JSON,一旦开头像 JSON 就转缓冲模式,避免把半截 JSON 推给客户端
        if (head.startsWith('{') || head.startsWith('```')) {
          jsonMode = true;
        } else if (cur.length > lastEmitted.length && cur.startsWith(lastEmitted)) {
          try { onDelta(cur.slice(lastEmitted.length)); } catch (_) {}
          lastEmitted = cur;
        }
      }

      const streaming = await this.isStreaming(page);
      if (cur === lastText && !streaming) stable++;
      else { stable = 0; lastText = cur; }
      // 连续 3 次(约 2 秒)既没新文字、也没有"停止"按钮 → 认为这一轮结束
      if (stable >= 3) break;
    }

    const replies = await this.getResponses(page);
    let text = replies.length > before ? replies[replies.length - 1] : '';
    text = stripThinkingHeader(cleanReplyText(text));

    // 出图场景:回复可能只有图片没有文字,这种情况不算超时
    let imagePathsOut = [];
    if (text) {
      imagePathsOut = await this.captureImages(page);
    } else {
      imagePathsOut = await this.captureImages(page);
      if (!imagePathsOut.length) {
        const err = new Error('ChatGPT 网页端未在 ' + Math.round(timeoutMs / 1000) + ' 秒内返回内容(超时)');
        err.code = 'TIMEOUT';
        throw err;
      }
    }

    // 识别网页端的限流/故障提示,给出可读错误(仅在回复很短时判断,避免误伤正常回答)
    if (text.length < 260) {
      const low = text.toLowerCase();
      if (/达到.{0,8}上限|已达.{0,8}限制|请求过于频繁|too many requests|try again later|something went wrong|出了点问题|unusual activity|异常活动|verify you are human/.test(low)) {
        throw new Error('ChatGPT 网页端提示限制: ' + text.slice(0, 140).replace(/\s+/g, ' '));
      }
    }

    // 粗略 token 估算:中文约 1.5 字符/token,英文约 4 字符/token
    const promptTokens = Math.ceil(prompt.length / 2);
    const completionTokens = Math.ceil(text.length / 2);
    this.lastTiming.genMs = Date.now() - tSent;
    this.lastTiming.totalMs = Date.now() - tStart;
    this.lastTiming.imagesIn = uploaded;
    this.lastTiming.imagesOut = imagePathsOut.length;
    return {
      text,
      imageUrls: imagePathsOut,
      timing: { ...this.lastTiming },
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  }

  // 抓回复里的图片并落盘。返回本地文件路径数组。
  // 为什么不直接把 <img src> 交给上层下载:ChatGPT 的图多半是 blob: 或带签名的
  // files.oaiusercontent.com 链接,出了页面就取不到。必须在页面上下文里转成 base64。
  async captureImages(page) {
    try {
      const { captureGeneratedImages } = require('./images');
      return await captureGeneratedImages(page, { dir: path.join(__dirname, '..', 'data', 'output') });
    } catch (_) {
      return [];
    }
  }

  async resetSession(sessionId) {
    this.sessions.delete(sessionId);
  }

  async status() {
    try {
      const page = await this.connect();
      return {
        connected: true,
        url: page.url(),
        sessions: this.sessions.size,
        cdp: this.cdpUrl,
        label: this.label || undefined,
        loggedIn: await this.isLoggedIn(page),
      };
    } catch (e) {
      return { connected: false, error: e.message, cdp: this.cdpUrl, label: this.label || undefined };
    }
  }
}

module.exports = { ChatGPTEngine, INPUT_SELECTORS, SEND_SELECTORS, STOP_SELECTORS };
