// Comments between two people in a shared document: the Comments pane counts each comment and reply once, on both sides, as it does
// in a document with nobody else in it.

import { test, expect } from '../fixtures';
import { addComment, commentsTitle, openDraft, expectPeople, newPerson, selectForward, shareWith, waitForCloudDoc } from './helpers';

/** The pane's title with this many comments; the other person's not seen yet are also counted as new (docs/unread.md), which this leaves aside. */
const counting = (n: number) => new RegExp(`^Comments \\(${n}( · \\d+ new)?\\)$`);

test('a comment and a reply count as two on both sides, and a second comment makes three', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  const bob = await newPerson(browser, 'bob');
  await bob.page.goto('/?doc=welcome'); // signed in once, so the owner can share with them
  await bob.app.ready();
  // A document made in the app, as people make them.
  await owner.app.blank();
  await owner.app.type('alpha beta gamma');
  const doc = await waitForCloudDoc(owner.page, (docs) => docs.find((d) => d.name.startsWith('Document')));
  await shareWith(owner.page, doc.id, bob.email, 'editor');
  await bob.page.goto(`/?doc=shared:${doc.id}`);
  await bob.app.ready();
  await expectPeople(owner.page, 2);
  await expectPeople(bob.page, 2);

  await bob.app.focus();
  await bob.app.press('Home');
  await selectForward(bob.app, 5);
  // Sent with Enter, as people do.
  const draft = await openDraft(bob.app);
  await draft.fill('Bob says hi');
  await draft.press('Enter');
  for (const page of [owner.page, bob.page]) await expect(commentsTitle(page)).toHaveText(counting(1));

  await owner.page.locator('.wm-comments .wm-comment').click();
  await owner.page.getByPlaceholder('Reply…').fill('Owner answers');
  await owner.page.getByPlaceholder('Reply…').press('Enter');
  for (const page of [owner.page, bob.page]) await expect(commentsTitle(page)).toHaveText(counting(2));
  // Resolved by bob: still a comment and a reply.
  await bob.page.locator('.wm-comments .wm-comment').first().click();
  await bob.page.getByRole('button', { name: 'Resolve' }).click();
  for (const page of [owner.page, bob.page]) await page.getByLabel('Show resolved').check();
  await expect(owner.page.locator('.wm-comments .wm-comment-resolved')).toHaveCount(1);
  for (const page of [owner.page, bob.page]) await expect(commentsTitle(page)).toHaveText(counting(2));

  await bob.app.focus();
  await bob.app.press('End');
  await bob.app.press('Shift+ArrowLeft');
  await addComment(bob.app, 'Another one');
  for (const page of [owner.page, bob.page]) await expect(commentsTitle(page)).toHaveText(counting(3));
  await bob.context.close();
  await owner.context.close();
});
