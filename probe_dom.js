// 现场探针:确认当前页面结构是否符合 engine 的选择器假设
// 用法:node probe_dom.js [cdpUrl]
const { chromium } = require('playwright-core');

const cdp = process.argv[2] || 'http://127.0.0.1:9224';

(async () => {
  const browser = await chromium.connectOverCDP(cdp);
  const ctx = browser.contexts()[0];
  const page = ctx.pages().find((p) => p.url().includes('chatgpt.com')) || ctx.pages()[0];
  await page.bringToFront().catch(() => {});

  const info = await page.evaluate(() => {
    const q = (s) => document.querySelectorAll(s).length;
    const txt = (el) => (el ? (el.innerText || el.value || '').slice(0, 80) : '');
    const composer = document.querySelector('#prompt-textarea') || document.querySelector('div.ProseMirror[contenteditable="true"]');
    return {
      url: location.href,
      title: document.title,
      counts: {
        promptTextarea: q('#prompt-textarea'),
        proseMirror: q('div.ProseMirror[contenteditable="true"]'),
        contenteditable: q('div[contenteditable="true"]'),
        textarea: q('textarea'),
        sendButton: q('button[data-testid="send-button"]'),
        submitBtn: q('#composer-submit-button'),
        stopButton: q('button[data-testid="stop-button"]'),
        fileInput: q('input[type="file"]'),
        assistantMsgs: q('[data-message-author-role="assistant"]'),
        loginButton: q('[data-testid="login-button"]'),
        turns: q('article[data-testid^="conversation-turn-"]'),
      },
      composer: composer ? { tag: composer.tagName, cls: composer.className, text: txt(composer) } : null,
      buttons: Array.from(document.querySelectorAll('button')).slice(0, 25).map((b) => ({
        testid: b.getAttribute('data-testid') || '',
        aria: b.getAttribute('aria-label') || '',
        text: (b.innerText || '').slice(0, 24),
        disabled: !!b.disabled || b.getAttribute('aria-disabled') === 'true',
      })),
      bodyHead: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close().catch(() => {});
})();
