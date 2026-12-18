'use strict';
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { run, start, stop, base, join, db } = require('./local-world.cjs');
const DB = require('better-sqlite3'),
  assert = require('node:assert/strict');
run(async () => {
  const rooms = ['veil', 'world'],
    users = {};
  await start();
  for (const room of rooms) users[room] = (await join('card', 'mastery37-' + room)).id;
  await stop();
  const d = new DB(db);
  for (const room of rooms) {
    d.prepare(
      'UPDATE characters SET name=?,level=15,hp=200,gold=30000,room=?,hall=?,x=?,z=?,gear_json=? WHERE identity_id=?'
    ).run(
      '试验小月',
      room,
      +(room === 'veil'),
      room === 'veil' ? 0 : 125,
      room === 'veil' ? 4 : -122,
      JSON.stringify({ glory: { stamps: 55 } }),
      users[room]
    );
    d.prepare('INSERT OR REPLACE INTO veil_pack VALUES(?,?,?)').run(
      users[room],
      1,
      JSON.stringify({
        arrived: true,
        day: Math.floor((Date.now() + 28800000) / 86400000),
        chests: { 0: { id: 'sample', name: '荒原斧手' } },
        done: [0, 0, 0],
        goals: [15, 3, 1],
        claimed: [],
        rune: 9,
        gem: 0,
        scroll: 0,
        tonic: 0,
        gear: [],
        skills: {},
        wear: {},
      })
    );
  }
  await start();
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-background-networking'],
  });
  try {
    for (const room of rooms) {
      const touch = (room === 'veil') !== !!process.env.MW_SWAP,
        page = await browser.newPage({
          hasTouch: touch,
          viewport: touch ? { width: 390, height: 844 } : { width: 1100, height: 720 },
        });
      const errors = [];
      page.on('pageerror', (err) => {
        console.log(err.message);
        errors.push(err.message);
      });
      page.on('response', (r) => {
        if (r.status() >= 400 && r.url().includes('.js')) errors.push(r.url());
      });
      page.setDefaultTimeout(25000);
      await page.addInitScript(
        (token) => localStorage.setItem('mw_device_token_v1', token),
        'mastery37-' + room
      );
      await page.goto('http://' + base + (room === 'veil' ? '/veil.html' : '/'), { waitUntil: 'commit' });
      const $ = (s) => page.locator(s);
      const btn = (name) => page.getByRole('button', { name, exact: true }).first();
      try {
        await $('#hudName').filter({ hasText: '试验小月' }).waitFor();
        if (room === 'world') {
          await $('#closeAccount2')
            .waitFor({ timeout: 5000 })
            .catch(() => {});
          if (await $('#closeAccount2').isVisible()) await $('#closeAccount2').click();
        }
        await $('#btnBag').click();
        await btn('✦ 技能').click();
        assert.equal(await $('.mwSkills button').count(), 5);
        await $('.mwPath button').first().click();
        await btn('确认').click();
        await $('.mwSkills button').first().filter({ hasText: '★☆☆' }).waitFor();
        await $('.mwSkills button').nth(3).click();
        await btn('自动中 · 切换为手动').click();
        await btn('切换为自动').waitFor();
        if (process.env.VEIL_PREVIEWS)
          await page.screenshot({
            path: 'backups/skills-' + room + (process.env.MW_SWAP ? '-swap' : '') + '.png',
          });
        const state = JSON.parse(d.prepare('SELECT json FROM veil_pack WHERE owner=?').get(users[room]).json);
        assert(state.skills.basic.lv === 1 && state.manual.forced);
        if (room === 'veil') {
          await $('dialog[open] nav button').filter({ hasText: '宝箱' }).click();
          if (process.env.VEIL_PREVIEWS)
            await page.screenshot({ path: 'backups/chest37' + (touch ? '' : '-desktop') + '.png' });
          await btn('♥ 红匣').click();
          await $('.mwPath').filter({ hasText: '已领' }).first().waitFor();
          await $('dialog[open] header button').first().click();
          await $('#minimap').click();
          await $('.mwAtlas').waitFor();
          if (process.env.VEIL_PREVIEWS)
            await page.screenshot({ path: 'backups/map37' + (touch ? '' : '-desktop') + '.png' });
          await $('.mwAtlas').click();
          await btn('追踪').click();
        } else await $('dialog[open] header button').first().click();
        const selector = (touch ? '#classBtns' : '#abClassSkills') + ' [data-mastery=forced]';
        await $(selector + '[data-mode=手动]').waitFor();
        assert((await $(selector).evaluate((n) => getComputedStyle(n, '::before').content)).includes('手动'));
        assert(
          !(await $('#attackMode').evaluate((n) => getComputedStyle(n, '::before').content)).includes('peace')
        );
        if (process.env.VEIL_PREVIEWS)
          await page.screenshot({ path: 'backups/hud37-' + room + (touch ? '-mobile' : '') + '.png' });
        const b = await $(selector).boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(790);
        await page.mouse.up();
        await $(selector + '[data-mode=自动]').waitFor();
        assert.deepEqual(errors, []);
        console.log('PASS', room, 'skills, ranks, automatic toggle, chest/map if available');
      } catch (e) {
        console.log(room, errors);
        if (process.env.VEIL_PREVIEWS)
          await page.screenshot({
            path: 'backups/fail-' + room + (process.env.MW_SWAP ? '-swap' : '') + '.png',
          });
        throw e;
      }
      await page.close();
    }
  } finally {
    d.close();
    await browser.close();
  }
});
