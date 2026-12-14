import path from 'node:path';
import { expect, test } from '@playwright/test';

const fixture = (name: string) => path.resolve('e2e/fixtures', name);

const SAMPLE = `个人简历
基本信息
姓名：李四
联系方式：175-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0
* 校级奖学金两次

技能
语言：TypeScript、JavaScript、SQL`;

async function enterLibrary(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByLabel('FL-XXXX-XXXX-XXXX').fill('FL-2026-Q4XY-8F3K');
  await page.getByRole('button', { name: '激活' }).click();
  await expect(page.getByRole('button', { name: '打开 示例简历' })).toBeVisible();
}

test('粘贴导入：检查页保留标题/姓名，导入并打开，只创建一份', async ({ page }) => {
  await enterLibrary(page);
  const before = await page.locator('.lib-card').count();
  await page.locator('.lib-import').click();
  await expect(page.getByRole('heading', { name: '导入简历' })).toBeVisible();
  await page.fill('#imp-paste-text', SAMPLE);
  await page.getByRole('button', { name: '解析这段文本' }).click();

  // 干净结果页：摘要 + 先检查内容
  await expect(page.locator('.imp-result.clean .imp-result-head h2')).toContainText('文件文字已提取：1/1 页');
  await expect(page.getByLabel('简历标题')).toHaveValue('个人简历');
  await page.getByRole('button', { name: '先检查内容' }).click();

  // 检查页：标题与姓名分开、只有一个姓名输入
  await expect(page.getByLabel('简历标题')).toHaveValue('个人简历');
  await expect(page.getByLabel('姓名')).toHaveValue('李四');
  await expect(page.locator('.imp-section-title').nth(1)).toHaveValue('教育经历');
  await expect(page.locator('.imp-entry textarea').first()).toHaveValue(/GPA 3.6\/4.0/);

  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await expect(page.locator('.ProseMirror')).toContainText('李四');
  await expect(page.locator('.ProseMirror')).toContainText('华中科技大学');

  await page.getByRole('button', { name: '返回简历库' }).click();
  await expect(page.getByRole('button', { name: '打开 个人简历' })).toBeVisible();
  expect(await page.locator('.lib-card').count()).toBe(before + 1);
});

test('Markdown 列表才生成要点：原文件 • 段落保留符号，正文可手动加要点', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* 星号要点
• 原文件项目符号段落
● 阶段一
- Markdown 成果`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();

  await expect(page.locator('textarea.is-bullet')).toHaveCount(2);
  const bulletValues = await page.locator('textarea.is-bullet').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(bulletValues.sort()).toEqual(['Markdown 成果', '星号要点'].sort());
  const paragraphValues = await page.locator('textarea.is-paragraph').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(paragraphValues.some((v) => v.includes('• 原文件项目符号段落'))).toBe(true);
  expect(paragraphValues.some((v) => v.includes('● 阶段一'))).toBe(true);

  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  const canvas = page.locator('.ProseMirror');
  await expect(page.locator('.tree-item.section-row')).toHaveCount(2);
  await expect(page.locator('.tree-label').filter({ hasText: '● 阶段一' })).toHaveCount(0);
  const bullets = canvas.locator('li[data-type="fl-bullet"]:not([data-kind="paragraph"])');
  await expect(bullets).toHaveCount(2);
  await expect(canvas.locator('li[data-kind="paragraph"]').filter({ hasText: '• 原文件项目符号段落' })).toHaveCount(1);

  // 正文里输入 Markdown 前缀 `* ` 才转成要点；普通段落不会自动加标记
  const paragraph = canvas.locator('li[data-kind="paragraph"]').filter({ hasText: '• 原文件项目符号段落' }).first();
  await paragraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.type('* ');
  await expect(bullets).toHaveCount(3);
  await expect(bullets.filter({ hasText: '• 原文件项目符号段落' })).toHaveCount(1);
  await expect(canvas.locator('li[data-kind="paragraph"]').filter({ hasText: '• 原文件项目符号段落' })).toHaveCount(0);
});

test('无后缀/长公司名 + 日期：各成条目，不被填成上一家职位', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Microsoft
2020-01 – 2022-01
* 平台交付
Visa 2022 - Present
* 支付网络
International Business Machines 2020 - 2022
* 企业服务`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(3);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Microsoft');
  await expect(heads.nth(0).locator('input').nth(1)).toHaveValue('');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2020-01 – 2022-01');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('Visa');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2022 – 至今');
  await expect(heads.nth(2).locator('input').nth(0)).toHaveValue('International Business Machines');
  await expect(heads.nth(2).locator('input').nth(2)).toHaveValue('2020 – 2022');
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(3);
  await expect(canvas).toContainText('平台交付');
  await expect(canvas).toContainText('支付网络');
  await expect(canvas).toContainText('企业服务');
});

test('组合回归：公司括号/日期限定词/相邻经历/技术栈/句末年份各归其位', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Microsoft (China) | Software Engineer | 2022 – Present (part-time)
* Built platform
Etsy | Frontend Developer | London
* Rebuilt checkout
Apache Kafka | SQL Server | Redis
* monitored
Led rollout of the cloud migration and trained three support teams in 2024
* trained support`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(2);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Microsoft (China)');
  await expect(heads.nth(0).locator('input').nth(1)).toHaveValue('Software Engineer');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2022 (part-time) – 至今');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('Etsy');
  await expect(heads.nth(1).locator('input').nth(1)).toHaveValue('Frontend Developer · London');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('Apache Kafka | SQL Server | Redis'))).toBe(true);
  expect(values.some((v) => v.includes('Led rollout of the cloud migration'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(2);
  await expect(canvas).toContainText('Microsoft (China)');
  await expect(canvas).toContainText('Etsy');
  await expect(canvas).toContainText('Apache Kafka | SQL Server | Redis');
  await expect(canvas).toContainText('Led rollout of the cloud migration');
});

test('自动导入保留日期限定词：part-time / expected 从原文到画布', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
GitHub
2022 Jan – Present (part-time)
* 负责开发者体验
甲公司
2024 (expected)
* 负责平台交付`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(2);
  const dates = await page.getByPlaceholder('起止时间').evaluateAll((els) =>
    els.map((e) => (e as HTMLInputElement).value),
  );
  expect(dates.some((v) => v.includes('(part-time)'))).toBe(true);
  expect(dates.some((v) => v.includes('(expected)'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('(part-time)');
  await expect(canvas).toContainText('(expected)');
});

test('组合回归 2：连接词机构名/Developer 技术栈/前置日期限定词', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Acme
2024-01 – 2024-12
* 负责 Acme 交付
The Department of Health and Social Care 2020 – 2023
* 负责公共健康项目
Docker | Chrome Developer Tools | Redis
* 负责监控告警
Etsy | Frontend Developer | London
(part-time) 2020 - 2022
* 负责 checkout
Led rollout of the cloud migration and trained three support teams in 2024`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(3);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Acme');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('The Department of Health and Social Care');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2020 – 2023');
  await expect(heads.nth(2).locator('input').nth(0)).toHaveValue('Etsy');
  await expect(heads.nth(2).locator('input').nth(2)).toHaveValue('(part-time) 2020 – 2022');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('Docker | Chrome Developer Tools | Redis'))).toBe(true);
  expect(values.some((v) => v.includes('Led rollout of the cloud migration'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(3);
  await expect(canvas).toContainText('The Department of Health and Social Care');
  await expect(canvas).toContainText('(part-time)');
  await expect(canvas).toContainText('Docker | Chrome Developer Tools | Redis');
  await expect(canvas).toContainText('Led rollout of the cloud migration');
});

test('组合回归 3：技术职位标题各自成条，区间正文不造假经历', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Orbit
2018 - 2020
* 负责 Orbit 交付
Acme | Database Engineer | London
2021 - 2023
* 负责数据库迁移
Stripe | API Engineer | London
2024 - 2025
* 负责支付 API
Oversaw the migration of three services to the cloud from 2020 to 2023
* 负责监控告警`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(3);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Orbit');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2018 – 2020');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('Acme');
  await expect(heads.nth(1).locator('input').nth(1)).toHaveValue('Database Engineer · London');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2021 – 2023');
  await expect(heads.nth(2).locator('input').nth(0)).toHaveValue('Stripe');
  await expect(heads.nth(2).locator('input').nth(1)).toHaveValue('API Engineer · London');
  await expect(heads.nth(2).locator('input').nth(2)).toHaveValue('2024 – 2025');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('Oversaw the migration of three services'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(3);
  await expect(canvas).toContainText('Acme');
  await expect(canvas).toContainText('Database Engineer');
  await expect(canvas).toContainText('Oversaw the migration of three services');
});

test('组合回归 4：Software Engineer II/Oracle SQL Developer/Office 机构', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Orbit
2018 - 2020
* 负责 Orbit 交付
Acme | Software Engineer II | London
2021 - 2023
* 负责平台迁移
Docker | Oracle SQL Developer | Redis
* 负责监控告警
Office of the Comptroller of the Currency 2021 - 2023
* 负责监管项目`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(3);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Orbit');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2018 – 2020');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('Acme');
  await expect(heads.nth(1).locator('input').nth(1)).toHaveValue('Software Engineer II · London');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2021 – 2023');
  await expect(heads.nth(2).locator('input').nth(0)).toHaveValue('Office of the Comptroller of the Currency');
  await expect(heads.nth(2).locator('input').nth(2)).toHaveValue('2021 – 2023');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('Docker | Oracle SQL Developer | Redis'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(3);
  await expect(canvas).toContainText('Software Engineer II');
  await expect(canvas).toContainText('Docker | Oracle SQL Developer | Redis');
  await expect(canvas).toContainText('Office of the Comptroller of the Currency');
});

test('组合回归 5：React Developer 职位 / Oracle 工具清单 / Coordinated 区间正文', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Orbit
2018 - 2020
* 负责 Orbit 交付
Acme | React Developer | Node.js Platform
2021 - 2023
* 负责 React 平台
Git | Oracle SQL Developer | DBeaver
* 2021 - 2023
* 负责数据库
Automated Logic Corporation 2021 - 2023
* 负责自动化
Coordinated the regional rollouts from 2020 to 2023
* 负责监控告警`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(3);
  const heads = page.locator('.imp-entry-head');
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('Orbit');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2018 – 2020');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('Acme');
  await expect(heads.nth(1).locator('input').nth(1)).toHaveValue('React Developer · Node.js Platform');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2021 – 2023');
  await expect(heads.nth(2).locator('input').nth(0)).toHaveValue('Automated Logic Corporation');
  await expect(heads.nth(2).locator('input').nth(2)).toHaveValue('2021 – 2023');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('Git | Oracle SQL Developer | DBeaver'))).toBe(true);
  expect(values.some((v) => v.includes('Coordinated the regional rollouts'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(3);
  await expect(canvas).toContainText('Acme');
  await expect(canvas).toContainText('React Developer');
  await expect(canvas).toContainText('Git | Oracle SQL Developer | DBeaver');
  await expect(canvas).toContainText('Coordinated the regional rollouts');
});

test('孤立日期行：不覆盖已有日期，结果页标记疑点并可修正', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Orbit
2018 - 2020
* 负责 Orbit 交付
2021 - 2023
2024 - 2025`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  await expect(page.locator('.imp-issues')).toContainText('日期行归属不明');
  await expect(page.getByRole('button', { name: '查看并处理' })).toHaveCount(2);
  await page.getByRole('button', { name: '查看并处理' }).nth(1).click();
  await expect(page.locator('.imp-inbox')).toBeVisible();
  const targetRow = page.locator('.imp-inbox-row').filter({ hasText: '2024 - 2025' });
  await expect(targetRow).toBeFocused();
  await expect(targetRow).toContainText('2024 - 2025');
  // 工作经历默认折叠；展开后才能交叉测试手动日期编辑
  await page.getByRole('button', { name: '展开' }).click();
  const orbitDate = page.locator('.imp-entry-head input').nth(2);
  await expect(orbitDate).toHaveValue('2018 – 2020');
  // 先手动改日期，再从待整理应用另一个日期：应用值必须覆盖旧草稿
  await orbitDate.fill('2019 - 2020');
  await orbitDate.press('Tab');
  await targetRow.getByLabel('选择要修正的经历').selectOption({ index: 1 });
  await targetRow.getByLabel('起止时间').fill('2024 - 2025');
  await targetRow.getByRole('button', { name: '应用日期' }).click();
  await expect(page.locator('.imp-inbox-row').filter({ hasText: '2024 - 2025' })).toHaveCount(0);
  await expect(orbitDate).toHaveValue('2024 – 2025');
  // 空白日期不能提交，也不能清除已有日期/疑点
  const remainingRow = page.locator('.imp-inbox-row').filter({ hasText: '2021 - 2023' });
  await remainingRow.getByLabel('选择要修正的经历').selectOption({ index: 1 });
  const emptyDate = remainingRow.getByLabel('起止时间');
  await emptyDate.fill(' ');
  await expect(remainingRow.getByRole('button', { name: '应用日期' })).toBeDisabled();
  await expect(remainingRow).toHaveCount(1);
  await emptyDate.fill('2027.01 - 2026.01');
  await remainingRow.getByRole('button', { name: '应用日期' }).click();
  await expect(remainingRow).toContainText('结束日期不能早于开始日期');
  await expect(remainingRow).toHaveCount(1);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('2024 – 2025');
  await expect(canvas).not.toContainText('2019 – 2020');
});

test('大纲树只显示分区：无条目/字段叶节点，分区行可拖拽换序', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
基本信息
姓名：张三
教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* 星号要点`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  const rows = page.locator('.tree-item.section-row');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.tree-item.sub')).toHaveCount(0);
  await expect(page.locator('.tree-item.leaf')).toHaveCount(0);
  await expect(page.locator('.tree-leaf-label')).toHaveCount(0);
  await expect(rows.nth(0).locator('.tree-label')).toHaveText('基本信息');
  await expect(rows.nth(1).locator('.tree-label')).toHaveText('教育经历');

  // 标题按钮保留原生键盘激活：Enter/Space 都触发 scrollIntoView
  await page.evaluate(() => {
    (window as unknown as { __scrollCalls: number }).__scrollCalls = 0;
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args: Parameters<Element['scrollIntoView']>) {
      (window as unknown as { __scrollCalls: number }).__scrollCalls += 1;
      return original.apply(this, args);
    };
  });
  const titleButton = rows.nth(0).locator('.tree-label');
  await titleButton.focus();
  await expect(titleButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __scrollCalls: number }).__scrollCalls)).toBe(1);
  await titleButton.focus();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __scrollCalls: number }).__scrollCalls)).toBe(2);

  const handle = rows.nth(1).locator('.tree-drag');
  const target = rows.nth(0);
  const hb = await handle.boundingBox();
  const tb = await target.boundingBox();
  expect(hb).not.toBeNull();
  expect(tb).not.toBeNull();
  await page.mouse.move(hb!.x + hb!.width / 2, hb!.y + hb!.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb!.x + hb!.width / 2, hb!.y + hb!.height / 2 - 6, { steps: 2 });
  await page.mouse.move(tb!.x + tb!.width / 2, tb!.y + tb!.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(rows.nth(0).locator('.tree-label')).toHaveText('教育经历');
  await expect(rows.nth(1).locator('.tree-label')).toHaveText('基本信息');

  // 键盘换序：聚焦拖拽把手 → ArrowDown 直接下移一位
  const keyboardHandle = rows.nth(0).locator('.tree-drag');
  await keyboardHandle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(0).locator('.tree-label')).toHaveText('基本信息');
  await expect(rows.nth(1).locator('.tree-label')).toHaveText('教育经历');

  // 再下移一次，换序后保存并重新打开仍保持
  await keyboardHandle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(0).locator('.tree-label')).toHaveText('教育经历');
  await page.keyboard.press('Control+S');
  await expect(page.locator('.toast')).toContainText('已保存');
  await page.getByRole('button', { name: '返回简历库' }).click();
  await page.getByRole('button', { name: '打开 张三' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  const reopened = page.locator('.tree-item.section-row');
  await expect(reopened.nth(0).locator('.tree-label')).toHaveText('教育经历');
  await expect(reopened.nth(1).locator('.tree-label')).toHaveText('基本信息');
});

test('清空姓名导入：页头保持空，导出被拦截', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', SAMPLE);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await page.getByLabel('姓名').fill('');
  await expect(page.locator('.imp-warn')).toContainText('姓名为空');

  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: '另存为归档…' }).click();
  await expect(page.locator('.toast', { hasText: '请先填写姓名再导出' })).toBeVisible();
});


test('DOCX：真实文件解析 → 检查 → 导入', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('import-sample.docx'));
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('李四');
  await expect(page.getByLabel('简历标题')).toHaveValue('个人简历');
  await expect(page.locator('.imp-section-title').nth(1)).toHaveValue('教育经历');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('华中科技大学');
});

test('PDF：中文文本层逐页提取 → 导入', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('import-sample.pdf'));
  await expect(page.locator('.imp-result.clean .imp-result-head h2')).toContainText('文件文字已提取：1/1 页');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('李四');
});

test('无文本 PDF：明确报错且不创建记录', async ({ page }) => {
  await enterLibrary(page);
  const before = await page.locator('.lib-card').count();
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('no-text.pdf'));
  await expect(page.locator('.imp-error')).toContainText('没有提取到可用文字');
  await expect(page.getByRole('button', { name: '导入并打开' })).toHaveCount(0);
  await page.getByRole('button', { name: '返回简历库' }).click();
  await expect(page.locator('.lib-card')).toHaveCount(before);
});

test('损坏/超 20MB PDF：明确报错且不创建记录', async ({ page }) => {
  await enterLibrary(page);
  const before = await page.locator('.lib-card').count();
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'broken.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('this is not a pdf'),
  });
  await expect(page.locator('.imp-error')).toContainText('解析失败');
  await page.getByRole('button', { name: '返回简历库' }).click();
  await expect(page.locator('.lib-card')).toHaveCount(before);

  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'too-large.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
  });
  await expect(page.locator('.imp-error')).toContainText('文件超过 20MB');
  await page.getByRole('button', { name: '返回简历库' }).click();
  await expect(page.locator('.lib-card')).toHaveCount(before);
});

test('回归：首行个人简历 + 显式空姓名 → 标题保留、姓名空、导出拦截', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `个人简历
基本信息
姓名：
联系方式：175-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await expect(page.getByLabel('简历标题')).toHaveValue('个人简历');
  await expect(page.locator('.imp-warn')).toContainText('姓名为空');
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: '另存为归档…' }).click();
  await expect(page.locator('.toast', { hasText: '请先填写姓名再导出' })).toBeVisible();
});

test('回归：双联系方式 → 基本信息那条采用，页头那条留在待整理并可追溯原文', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
电话：138-0000-0000

基本信息
姓名：张三
联系方式：139-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  await expect(page.locator('.imp-issues')).toContainText('页头联系方式');
  await page.getByRole('button', { name: '查看并处理' }).click();
  await expect(page.locator('.imp-nav.warn.active')).toBeVisible();
  await expect(page.getByLabel('联系方式')).toHaveValue('139-0000-0000');
  await expect(page.locator('.imp-inbox')).toContainText('138-0000-0000');
  await page.getByRole('button', { name: '查看提取原文' }).click();
  await expect(page.locator('.imp-raw-row').filter({ hasText: '138-0000-0000' })).toContainText('待整理内容');
  await page.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('139-0000-0000');
  await expect(canvas).toContainText('138-0000-0000');
  await expect(canvas).toContainText('待整理内容');
});

test('重复邮箱 + 同行手机号：成品保留手机号与邮箱', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
邮箱：zhang@example.com
手机：138-0000-0000 / zhang@example.com

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const contact = page.getByLabel('联系方式');
  await expect(contact).toHaveValue(/zhang@example\.com/);
  await expect(contact).toHaveValue(/138-0000-0000/);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('zhang@example.com');
  await expect(canvas).toContainText('138-0000-0000');
});

test('无基本信息标题：显式姓名/意向优先，裸页头姓名进待整理', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
姓名：李四
求职意向：前端工程师

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('李四');
  await expect(page.getByLabel('求职意向')).toHaveValue('前端工程师');
  await expect(page.locator('.imp-inbox')).toContainText('张三');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('李四');
  await expect(page.locator('.ProseMirror')).toContainText('前端工程师');
});

test('页头手机+邮箱：两行都保留，干净结果不丢邮箱', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
电话：138-0000-0000
邮箱：zhang@example.com

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const contact = page.getByLabel('联系方式');
  await expect(contact).toHaveValue(/138-0000-0000/);
  await expect(contact).toHaveValue(/zhang@example.com/);
  await page.getByRole('button', { name: '查看提取原文' }).click();
  await expect(page.locator('.imp-raw-row').filter({ hasText: 'zhang@example.com' })).toContainText('基本信息');
  await page.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('zhang@example.com');
});

test('检查页单日期写回：2024-11 不截断，画布保留完整年月', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
教育经历
华中科技大学 · 软件工程 · 本科
2024-11`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const date = page.getByPlaceholder('起止时间');
  await expect(date).toHaveValue('2024-11');
  await date.fill('2024-11');
  await date.press('Tab');
  await expect(date).toHaveValue('2024-11');
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('2024-11');
});

test('英文 Markdown 要点不提升为分区：Education/Built/Impact 留在当前经历', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
Microsoft
2024-01 – 2024-12
* Education
- Built learning tools
* Impact`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(1);
  await expect(page.locator('.imp-block textarea.is-bullet')).toHaveCount(3);
  await expect(page.locator('.imp-card').filter({ hasText: '教育经历' })).toHaveCount(0);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(page.locator('.tree-item.section-row')).toHaveCount(2);
  await expect(page.locator('.tree-label').filter({ hasText: '教育经历' })).toHaveCount(0);
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(1);
  await expect(canvas).toContainText('Education');
  await expect(canvas).toContainText('Built learning tools');
  await expect(canvas).toContainText('Impact');
});

test('日期编辑：输入过程不改写，导入后画布保留 2024-10 – 2024-12', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
教育经历
华中科技大学 · 软件工程 · 本科
2024-01 – 2024-06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const date = page.getByPlaceholder('起止时间');
  await expect(date).toHaveValue('2024-01 – 2024-06');
  await date.fill('2024-10 – 2024-12');
  await expect(date).toHaveValue('2024-10 – 2024-12');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('2024-10');
  await expect(page.locator('.ProseMirror')).toContainText('2024-12');
});

test('检查页日期改写：2022 Jan - Present 完整写回并保留至今状态', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
甲公司
2024-01 – 2024-06
* 负责交付`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const date = page.getByPlaceholder('起止时间');
  await date.fill('2022 Jan - Present');
  await date.press('Tab');
  // 输入框保留用户原文；导入后的画布才用规范化日期
  await expect(date).toHaveValue('2022 Jan - Present');
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(1);
  await expect(canvas).toContainText('2022 Jan');
  await expect(canvas).toContainText('至今');
});

test('检查页自由日期：Fall 2024 (expected) 无法完整解析时保留原文', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
教育经历
华中科技大学 · 软件工程 · 本科
2024-01 – 2024-06`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const date = page.getByPlaceholder('起止时间');
  await date.fill('Fall 2024 (expected)');
  await date.press('Tab');
  await expect(date).toHaveValue('Fall 2024 (expected)');
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('Fall 2024 (expected)');
});

test('正文年份不造经历：2024年负责… 留在甲公司正文', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
甲公司
2024-01 – 2024-12
2024年负责支付系统迁移并完成零停机发布
* 负责监控告警`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(1);
  await expect(page.locator('.imp-entry-head input').nth(0)).toHaveValue('甲公司');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('2024年负责支付系统迁移'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(1);
  await expect(canvas).toContainText('2024年负责支付系统迁移');
});

test('多竖线：真实标题另起经历，技术栈留在正文', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
工作经历
甲公司
2024-01 – 2024-12
一段正文
GitHub | Software Engineer | Remote
* 负责开发者体验
Apache Kafka | SQL Server | Redis
* 负责监控告警`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-entry')).toHaveCount(2);
  await expect(page.locator('.imp-entry-head').nth(1).locator('input').nth(0)).toHaveValue('GitHub');
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(2);
  await expect(canvas).toContainText('GitHub');
  await expect(canvas).toContainText('Apache Kafka | SQL Server | Redis');
});

test('来源页有内容：返回先确认，取消不丢输入', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', '张三\n教育经历');
  await page.getByRole('button', { name: '返回简历库' }).click();
  await expect(page.locator('.guard-box')).toContainText('已输入或选择的内容不会保存');
  await page.locator('.guard-box').getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('heading', { name: '导入简历' })).toBeVisible();
  await expect(page.locator('#imp-paste-text')).toHaveValue('张三\n教育经历');
  await page.getByRole('button', { name: '返回简历库' }).click();
  await page.getByRole('button', { name: '放弃并返回库' }).click();
  await page.locator('.lib-import').waitFor();
});

test('大段粘贴：插入前选择；导入为新简历预填且当前文档不变', async ({ page }) => {
  await enterLibrary(page);
  await page.getByRole('button', { name: '打开 示例简历' }).click();
  const canvas = page.locator('.ProseMirror');
  await canvas.locator('li[data-type="fl-bullet"]').first().click();
  const token = 'LARGE-PASTE-TOKEN '.repeat(30);
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.querySelector('.ProseMirror')?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, token);
  await expect(page.locator('.meta-win h3')).toContainText('这段内容较长');
  await expect(canvas).not.toContainText(token);

  await page.getByRole('button', { name: '导入为新简历' }).click();
  await expect(page.getByRole('heading', { name: '导入简历' })).toBeVisible();
  await expect(page.locator('#imp-paste-text')).toHaveValue(token.trim());
  await page.getByRole('button', { name: '返回简历库' }).click();
  await page.getByRole('button', { name: '放弃并返回库' }).click();
  await expect(page.getByRole('button', { name: '打开 示例简历' })).toBeVisible();
  await page.getByRole('button', { name: '打开 示例简历' }).click();
  await expect(page.locator('.ProseMirror')).not.toContainText(token);
});

test('DOCX 表格与图片：表格逐格平铺、图片提示不导入', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('import-table.docx'));
  await expect(page.locator('.imp-issues')).toContainText('图片中的文字不会导入');
  await page.getByRole('button', { name: '先检查内容' }).click();
  const values = await page.locator('.imp-entry input, .imp-entry textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLInputElement | HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('任务拖拽与本地持久化'))).toBe(true);
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('任务拖拽与本地持久化');
});

test('PDF 逐页：第 2 页无文本保留为待确认', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('mixed-pdf.pdf'));
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  await expect(page.locator('.imp-issues')).toContainText('第 2 页没有可提取文字');
  await page.getByRole('button', { name: '对照原文' }).click();
  const rawRow = page.locator('.imp-raw-row[data-raw-page="2"]');
  await expect(rawRow).toContainText('没有可提取文字');
  await expect(rawRow).toHaveClass(/is-focus/);
  await expect(rawRow).toBeFocused();
  await page.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('王五');
});

test('多张无文字页：每个「对照原文」定位各自源页', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('multi-no-text.pdf'));
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  const row3 = page.locator('.imp-issue-row').filter({ hasText: '第 3 页' });
  await expect(row3).toBeVisible();
  await row3.getByRole('button', { name: '对照原文' }).click();
  const raw3 = page.locator('.imp-raw-row[data-raw-page="3"]');
  await expect(raw3).toHaveClass(/is-focus/);
  await expect(raw3).toBeFocused();
  await page.locator('.imp-raw-win').getByRole('button', { name: '关闭' }).click();
  const row2 = page.locator('.imp-issue-row').filter({ hasText: '第 2 页' });
  await row2.getByRole('button', { name: '对照原文' }).click();
  const raw2 = page.locator('.imp-raw-row[data-raw-page="2"]');
  await expect(raw2).toHaveClass(/is-focus/);
  await expect(raw2).toBeFocused();
  await page.locator('.imp-raw-win').getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '放弃并返回库' }).click();
  await page.locator('.lib-import').waitFor();
});

test('PDF 分栏/表格：低置信页提示，不进入快速路径；普通 PDF 仍快速', async ({ page }) => {
  await enterLibrary(page);
  for (const [file, label] of [
    ['two-column.pdf', '分栏'],
    ['two-column-offset.pdf', '错位分栏'],
    ['table-layout.pdf', '表格'],
    ['table-short.pdf', '短表格'],
  ] as const) {
    await page.locator('.lib-import').click();
    await page.locator('input[type=file]').setInputFiles(fixture(file));
    await expect(page.locator('.imp-result.issues')).toBeVisible();
    await expect(page.locator('.imp-issues')).toContainText('可能是分栏或表格');
    await page.getByRole('button', { name: '对照原文' }).first().click();
    const row = page.locator('.imp-raw-row[data-raw-page="1"]').filter({ hasText: '可能是分栏或表格' });
    await expect(row).toHaveClass(/is-focus/);
    await expect(page.locator('.imp-raw-block[data-raw-page="1"]').first()).toBeFocused();
    await page.locator('.imp-raw-win').getByRole('button', { name: '关闭' }).click();
    await page.getByRole('button', { name: '取消' }).click();
    await page.getByRole('button', { name: '放弃并返回库' }).click();
    await page.locator('.lib-import').waitFor();
    expect(label).toBeTruthy();
  }
});

test('单栏右对齐日期：不误报为分栏/表格', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('single-column-dates.pdf'));
  await expect(page.locator('.imp-result')).toBeVisible();
  await expect(page.locator('.imp-issues')).toHaveCount(0);
});

test('篇幅软上限：9 条经历全部保留并提示会分页', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  const lines = ['张三', '基本信息', '姓名：张三', '实习经历'];
  for (let i = 0; i < 9; i += 1) {
    lines.push(`公司${i + 1} · 前端开发`, '2024.01 – 2024.12', `* 第 ${i + 1} 条成果`);
  }
  await page.fill('#imp-paste-text', lines.join('\n'));
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-over')).toContainText('建议上限 8 条');
  await expect(page.locator('.imp-entry')).toHaveCount(9);
  const dates = await page.getByPlaceholder('起止时间').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(dates).toEqual(Array(9).fill('2024.01 – 2024.12'));
  await page.locator('.imp-nav').filter({ hasText: '实习经历' }).click();
  await expect(page.locator('.imp-nav').filter({ hasText: '实习经历' })).toHaveClass(/active/);
  await expect.poll(() => page.locator('.imp-main').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('公司1');
  await expect(canvas).toContainText('公司9');
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: 'PDF（定稿版）' }).click();
  await expect(page.locator('.guard-box')).toContainText('建议上限');
  await page.locator('.guard-box').getByRole('button', { name: '取消' }).click();
});

test('待整理内容可指派到分区，原文去向同步', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
基本信息
姓名：张三
一段无法归类的说明
教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-inbox')).toContainText('一段无法归类的说明');
  await page.locator('.imp-inbox select').selectOption({ label: '教育经历' });
  await expect(page.locator('.imp-inbox')).toHaveCount(0);
  await expect(page.locator('.imp-issue-chip')).toHaveCount(0);
  await expect(page.locator('.imp-issue-row')).toHaveCount(0);
  await page.locator('.imp-nav').filter({ hasText: '教育经历' }).click();
  const values = await page.locator('.imp-entry textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(values.some((v) => v.includes('一段无法归类的说明'))).toBe(true);
  await page.getByRole('button', { name: '查看提取原文' }).click();
  await expect(page.locator('.imp-raw-row').filter({ hasText: '一段无法归类的说明' })).toContainText('教育经历');
});

test('大段粘贴：选择贴到当前简历后正常插入', async ({ page }) => {
  await enterLibrary(page);
  await page.getByRole('button', { name: '打开 示例简历' }).click();
  const canvas = page.locator('.ProseMirror');
  await canvas.locator('li[data-type="fl-bullet"]').first().click();
  const token = 'KEEP-IN-CURRENT '.repeat(30);
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.querySelector('.ProseMirror')?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, token);
  await expect(page.locator('.meta-win h3')).toContainText('这段内容较长');
  await page.getByRole('button', { name: '贴到当前简历' }).click();
  await expect(page.locator('.meta-win')).toHaveCount(0);
  await expect(canvas).toContainText('KEEP-IN-CURRENT');
});

test('导出前守关：待整理内容存在时先确认，取消不导出', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
电话：138-0000-0000

基本信息
姓名：张三
联系方式：139-0000-0000

教育经历
华中科技大学 · 软件工程 · 本科
2022.09 – 2026.06
* GPA 3.6/4.0`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '直接导入' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: 'PDF（定稿版）' }).click();
  await expect(page.locator('.guard-box')).toContainText('导出前检查');
  await expect(page.locator('.guard-box')).toContainText('待整理内容');
  await page.locator('.guard-box').getByRole('button', { name: '去处理' }).click();
  await expect(page.locator('.guard-box')).toHaveCount(0);
  await expect(page.locator('section[data-type="fl-section"][data-section-type="inbox"]')).toBeVisible();
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: 'PDF（定稿版）' }).click();
  await expect(page.locator('.guard-box')).toBeVisible();
  await page.locator('.guard-box').getByRole('button', { name: '取消' }).click();
  await expect(page.locator('.guard-box')).toHaveCount(0);

  // 归档是备份语义：跳过成品警告（浏览器模式随后给桌面版提示）
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: '另存为归档…' }).click();
  await expect(page.locator('.guard-box')).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: '归档导出需在桌面版使用' })).toBeVisible();
});

test('原文件内容结构：段落/要点/条目头/跨页标题/技能子标题', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('structure-sample.pdf'));
  await expect(page.locator('.imp-result')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();

  const titles = await page.locator('.imp-section-title').evaluateAll((els) =>
    els.map((e) => (e as HTMLInputElement).value),
  );
  expect(titles).toEqual(expect.arrayContaining(['个人简介', '工作经历', '项目经历', '专业技能']));
  expect(titles.filter((t) => t === '项目经历')).toHaveLength(1);

  const summaryCard = page.locator('#imp-sec-section-pdf-1-3');
  await expect(summaryCard.locator('.imp-block-kap').first()).toHaveText('段落');
  await expect(summaryCard.locator('textarea.is-paragraph').first()).toHaveValue(/大模型应用开发经验/);

  const work = page.locator('#imp-sec-section-pdf-1-6');
  const head = work.locator('.imp-entry-head').first();
  await expect(head.locator('input').nth(0)).toHaveValue('XXXX科技有限公司');
  await expect(head.locator('input').nth(1)).toHaveValue('人工智能应用开发工程师');
  await expect(head.locator('input').nth(2)).toHaveValue('2024-10 – 2026-09');

  const cardByTitle = async (title: string) =>
    page.locator(`#${await page.evaluate((t) => {
      const input = [...document.querySelectorAll<HTMLInputElement>('input.imp-section-title')]
        .find((el) => el.value === t);
      return input?.closest('.imp-card')?.id ?? '';
    }, title)}`);

  const projects = await cardByTitle('项目经历');
  await expect(projects.locator('.imp-entry')).toHaveCount(2);

  const skill = await cardByTitle('专业技能');
  await expect(skill.locator('.imp-block-kap').first()).toHaveText('段落');
  const skillValues = await skill.locator('textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  expect(skillValues).toContain('Agent 与编排');
  expect(skillValues.some((v) => v.includes('• 能独立实现 ReAct'))).toBe(true);
  expect(skillValues.some((v) => v.includes('• 按角色拆分'))).toBe(true);
  // PDF 的 • 是排版符号，不是 Markdown 列表：保留为段落，不再自动变成要点
  await expect(skill.locator('textarea.is-bullet')).toHaveCount(0);

  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('XXXX科技有限公司');
  await expect(canvas).toContainText('大模型应用开发经验');
  expect(await canvas.locator('li[data-kind="paragraph"]').count()).toBeGreaterThan(0);
  await expect(canvas).toContainText('• 能独立实现 ReAct');
  expect(await canvas.locator('.fl-entry-head.is-plain').first().evaluate((el) => getComputedStyle(el).display)).toBe('none');
});

test('导入页布局：粘贴框默认撑满、底栏贴底且说明常显', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  const grow = await page.locator('.imp-paste-grow').boundingBox();
  expect(grow?.height ?? 0).toBeGreaterThan(120);
  const foot = await page.locator('.imp-foot').boundingBox();
  const viewport = page.viewportSize()!;
  expect((foot?.y ?? 0) + (foot?.height ?? 0)).toBeGreaterThan(viewport.height - 45);
  expect((foot?.y ?? 0) - ((grow?.y ?? 0) + (grow?.height ?? 0))).toBeLessThan(110);
  await expect(page.locator('.imp-note')).toContainText('解析在本机完成');
});

test('两份工作：同字号正文不吞第二份条目头', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('two-jobs.pdf'));
  await expect(page.locator('.imp-result')).toBeVisible();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const heads = page.locator('.imp-entry-head');
  await expect(heads).toHaveCount(2);
  await expect(heads.nth(0).locator('input').nth(0)).toHaveValue('甲公司');
  await expect(heads.nth(0).locator('input').nth(2)).toHaveValue('2024-01 – 2024-06');
  await expect(heads.nth(1).locator('input').nth(0)).toHaveValue('乙科技有限公司');
  await expect(heads.nth(1).locator('input').nth(2)).toHaveValue('2024-07 – 2024-12');
  const values = await page.locator('.imp-block textarea').evaluateAll((els) =>
    els.map((e) => (e as HTMLTextAreaElement).value),
  );
  const first = values.findIndex((v) => v.includes('甲项目'));
  const second = values.findIndex((v) => v.includes('乙项目'));
  expect(first).toBeGreaterThanOrEqual(0);
  expect(second).toBeGreaterThan(first);
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toContainText('乙科技有限公司');
  await expect(page.locator('.ProseMirror')).toContainText('负责乙项目架构与上线');
});

test('获奖年份：检查页与画布都可见，不进隐藏条目头', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.fill('#imp-paste-text', `张三
获奖经历
* 年度杰出员工
2024`);
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  const cardId = await page.evaluate(() => {
    const input = [...document.querySelectorAll<HTMLInputElement>('input.imp-section-title')]
      .find((el) => el.value === '获奖经历');
    return input?.closest('.imp-card')?.id ?? '';
  });
  const card = page.locator(`#${cardId}`);
  await expect(card.locator('textarea')).toHaveCount(2);
  const values = await card.locator('textarea').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
  expect(values).toContain('2024');
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas).toContainText('2024');
  await expect(canvas).toContainText('年度杰出员工');
});

test('英文双栏：列结构被识别并提示，不进入快速路径', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('two-column-en.pdf'));
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  await expect(page.locator('.imp-issues')).toContainText('可能是分栏或表格');
});

test('窄英文双栏：右栏起点不足 300pt 也能识别', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('two-column-en-narrow.pdf'));
  await expect(page.locator('.imp-result.issues')).toBeVisible();
  await expect(page.locator('.imp-issues')).toContainText('可能是分栏或表格');
});

test('单栏英文右对齐日期（Jan 2022 – Present）不误报，八条经历进入成品', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.locator('input[type=file]').setInputFiles(fixture('right-dates-en.pdf'));
  await expect(page.locator('.imp-result.clean')).toBeVisible();
  await expect(page.locator('.imp-issues')).toHaveCount(0);
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.getByLabel('姓名')).toHaveValue('');
  await expect(page.locator('.imp-entry')).toHaveCount(8);
  const orgs = await page.locator('.imp-entry-head').evaluateAll((heads) =>
    heads.map((head) => (head.querySelectorAll('input')[0] as HTMLInputElement | undefined)?.value ?? ''),
  );
  expect(orgs).toEqual(Array.from({ length: 8 }, (_, i) => `Company ${i + 1}`));
  await page.getByRole('button', { name: '导入并打开' }).click();
  const canvas = page.locator('.ProseMirror');
  await expect(canvas.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(8);
  await expect(canvas).toContainText('Company 1');
  await expect(canvas).toContainText('Company 8');
  await expect(canvas).not.toContainText('Experience');
});

test('条目计数同口径：段落引言不计入篇幅守关', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  const lines = ['张三', '基本信息', '姓名：张三', '实习经历', '一段引言正文。'];
  for (let i = 1; i <= 8; i += 1) {
    lines.push(`公司${i} · 前端开发`, '2024.01 – 2024.12', `* 成果${i}`);
  }
  await page.fill('#imp-paste-text', lines.join('\n'));
  await page.getByRole('button', { name: '解析这段文本' }).click();
  await page.getByRole('button', { name: '先检查内容' }).click();
  await expect(page.locator('.imp-over')).toHaveCount(0);
  await page.getByRole('button', { name: '导入并打开' }).click();
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.getByRole('button', { name: '文件' }).click();
  await page.getByRole('menuitem', { name: 'PDF（定稿版）' }).click();
  await expect(page.locator('.guard-box')).toHaveCount(0);

  // 复制入口同口径：8 条已达建议上限 → 先确认；取消不新增
  await expect(page.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(8);
  await page.locator('.fl-entry-head:not(.is-plain) button[aria-label="条目操作"]').first().click();
  await page.locator('.ctx-menu').getByRole('menuitem', { name: '复制条目' }).click();
  await expect(page.locator('.guard-box')).toContainText('建议上限');
  await page.locator('.guard-box').getByRole('button', { name: '取消' }).click();
  await expect(page.locator('.fl-entry-head:not(.is-plain)')).toHaveCount(8);
});

test('暗色主按钮与占位文字对比度 ≥ 4.5:1', async ({ page }) => {
  await enterLibrary(page);
  await page.locator('.lib-import').click();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(200);
  const ratio = await page.locator('.imp-btn.primary').evaluate((el) => {
    const parse = (value: string) => value.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
    const lum = (rgb: number[]) => {
      const c = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const style = getComputedStyle(el);
    const a = lum(parse(style.backgroundColor));
    const b = lum(parse(style.color));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  const placeholderRatio = await page.locator('#imp-paste-text').evaluate((el) => {
    const parse = (value: string) => value.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
    const lum = (rgb: number[]) => {
      const c = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const bg = lum(parse(getComputedStyle(el).backgroundColor));
    const fg = lum(parse(getComputedStyle(el, '::placeholder').color));
    return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  });
  expect(placeholderRatio).toBeGreaterThanOrEqual(4.5);
});
