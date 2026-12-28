import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { browser, confirmMove, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

test('a different opening becomes a checked lesson without moving the original lesson', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, root + '/packages/games/chess');
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const base = stack.shellUrl + '/g/' + linkToken;
      const capture = async (name: string) => {
        if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` });
      };
      const item = (id: string) => page.frameLocator('iframe[data-testid=game-frame]').locator('[data-item="' + id + '"]');
      const see = (id: string) => page.getByTestId(id).waitFor();
      const press = (id: string) => page.getByTestId(id).click();
      await page.goto(base + '/learn');
      await see('lesson-show');
      const original = page.url();
      const game = page.frameLocator('iframe[data-testid=game-frame]');
      await game.locator('[data-square="d2"]').press('Enter');
      await game.locator('[data-square="d4"][aria-label*="move here"]').press('Enter');
      await confirmMove(page);
      await see('lesson-fork');
      await capture('alternate');
      await press('lesson-fork');
      await page.waitForURL(/\/t\/local-[a-f0-9]+$/);
      const practice = page.url();
      await waitSeq(page, 2, Infinity);
      await waitYourTurn(page);
      await capture('practice');
      await press('lesson-return');
      await see('lesson-show');
      assert.equal(page.url(), original);
      assert.match(await page.getByTestId('lesson-text').innerText(), /e2 to e4/);
      await waitYourTurn(page);
      assert.equal(await page.getByTestId('seat-view').getAttribute('data-seq'), '0');

      await page.goto(practice);
      await waitYourTurn(page);
      await item('tag:resign').press('Enter');
      await confirmMove(page);
      await press('summary-close');
      await press('watch-replay');
      await press('replay-next');
      await page.locator('[data-testid=replay-scrubber][aria-valuenow="1"]').waitFor();
      await press('make-lesson');
      const prompt = 'Open with the queen’s pawn. Play d4.';
      await page.getByLabel('Move to teach').fill(prompt);
      await page.getByLabel('After the last move').fill('Your pawn controls e5.');
      await capture('studio');
      const file = page.waitForEvent('download');
      await press('lesson-download');
      const download = await file;
      assert.equal(download.suggestedFilename(), 'tutorial.json');
      const saved = JSON.parse(await readFile(await download.path(), 'utf8'));
      assert.equal(saved.steps[0].text, prompt);
      assert.equal(saved.steps[0].moves[0].to, 'd4');
      assert.equal(saved.steps.length, 2);
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.getByRole('button', { name: 'Copy playable link' }).click();
      await page.getByText('Playable link copied').waitFor();
      const link = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(link.split('#')[0], base + '/learn');
      const friend = await b.newPage();
      await friend.goto(link);
      await friend.getByRole('button', { name: 'Play lesson' }).click();
      await friend.getByTestId('lesson-show').waitFor();
      assert.equal(await friend.getByTestId('lesson-text').innerText(), prompt);
      const shared = friend.url();
      const payload = JSON.parse(decodeURIComponent(link.split('#exercise=')[1]));
      await friend.goto(base + '/learn#exercise=' + encodeURIComponent(JSON.stringify({ ...payload, version: 'other' })));
      await friend.getByRole('button', { name: 'Play lesson' }).click();
      await friend.getByText('This exercise needs a different game version.').waitFor();
      for (const bad of ['%2', 'null']) {
        await friend.goto(base + '/learn#exercise=' + bad);
        await friend.getByRole('button', { name: 'Play lesson' }).click();
        await friend.getByText('This lesson link is incomplete.').waitFor();
      }
      await friend.getByRole('link', { name: 'Back to game' }).click();
      await friend.getByText('Open a lesson file').click();
      const importFile = (body: unknown) => friend.getByLabel('Lesson file').setInputFiles({
        name: 'tutorial.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(body)),
      });
      await importFile({ ...saved, seats: 50 });
      await friend.getByText('Check the player count for this game.').waitFor();
      await friend.goto(shared);
      await friend.getByTestId('lesson-show').waitFor();
      assert.equal(await friend.getByTestId('lesson-text').innerText(), prompt);
      await friend.getByTestId('lesson-skip').click();
      await friend.getByText('Open a lesson file').click();
      saved.steps[0].text = 'A new explanation.';
      saved.steps[0].moves = [{ to: 'd4' }];
      await importFile(saved);
      await friend.getByTestId('lesson-show').waitFor();
      assert.equal(await friend.getByTestId('lesson-text').innerText(), 'A new explanation.');
      await waitYourTurn(friend);
      await friend.getByTestId('lesson-show').click();
      await confirmMove(friend);
      await friend.getByText('Your pawn controls e5.', { exact: true }).waitFor();
      await friend.getByTestId('lesson-play').click();
      await friend.getByText('Open a lesson file').waitFor();
      await friend.close();
      await press('lesson-preview');
      await see('lesson-show');
      assert.notEqual(page.url(), original);
      assert.equal(await page.getByTestId('lesson-text').innerText(), prompt);
      await waitYourTurn(page);
      await capture('preview');
      await press('lesson-show');
      await confirmMove(page);
      await page.getByText('Your pawn controls e5.', { exact: true }).waitFor();
      await page.goto(base + '/learn');
      await see('lesson-show');
      assert.equal(page.url(), original);
      assert.match(await page.getByTestId('lesson-text').innerText(), /e2 to e4/);
    } finally {
      await b.close();
    }
  });
});
