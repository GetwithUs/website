import type { BrowserContext } from "@playwright/test";
import {
  clientIdByName,
  clientOrder,
  clientRow,
  deleteClients,
  deletePosts,
  displayOrders,
  insertClient,
  insertPost,
  holdClientLock,
  holdClientSlug,
  milestoneTitles,
  postSlug,
  setDisplayOrder,
  waitForLockWaiters,
} from "./support/admin-content";
import { createAdminSession, insertVerifiedLead, leadEvents } from "./support/db";
import { baseUrl } from "./support/env";
import { expect, test } from "./support/test";

async function signIn(context: BrowserContext): Promise<void> {
  const token = await createAdminSession();
  await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);
}

/**
 * Drops the console lines a spec expects and nothing else. Chromium logs every 4xx answer to fetch
 * as a console error ("the server responded with a status of 409"), and a stored image address it
 * cannot load as another.
 */
function allowConsoleErrors(problems: string[], expected: string): void {
  for (let i = problems.length - 1; i >= 0; i--) {
    if (problems[i]!.includes(expected)) problems.splice(i, 1);
  }
}

const failedWith = (status: number) => `the server responded with a status of ${status}`;

test.describe("admin", () => {
  test("an unauthenticated visit redirects to sign-in with the destination kept", async ({
    page,
  }) => {
    await page.goto("/admin/leads");
    await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fleads$/);
    await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
  });

  test("sign-in answers the same for any address and offers to send another link", async ({
    page,
  }) => {
    const email = `not.on.the.list.${Date.now()}@example.com`;
    await page.goto("/admin/login");
    // Not on the team list: the answer must not reveal that.
    await page.getByLabel("Work email").fill(email);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await page.getByRole("button", { name: "Send another link" }).click();
    await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
    // Focus and the address come back with the form, so a keyboard user can send again at once.
    await expect(page.getByLabel("Work email")).toBeFocused();
    await expect(page.getByLabel("Work email")).toHaveValue(email);
  });

  test("a signed-in admin sees the lead and a status change writes an event", async ({
    page,
    context,
  }) => {
    const lead = await insertVerifiedLead(`E2E Lead ${Date.now()}`);
    const token = await createAdminSession();
    await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);

    await page.goto("/admin/leads");
    await expect(page.getByRole("heading", { name: "Leads", exact: true })).toBeVisible();
    await page.getByRole("link", { name: /E2E Lead/ }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/leads/${lead.id}$`));

    await page
      .getByLabel("Status", { exact: true })
      .locator("visible=true")
      .selectOption("contacted");
    await expect(page.getByText("Status changed to Contacted")).toBeVisible();

    await expect
      .poll(async () => (await leadEvents(lead.id)).filter((e) => e.type === "status_changed"))
      .toEqual([
        {
          type: "status_changed",
          actor: "admin@example.com",
          data: { from: "new", to: "contacted" },
        },
      ]);
  });

  test.describe("clients and blog editors", () => {
    const created = { clients: [] as string[], posts: [] as string[] };

    test.afterEach(async () => {
      await deleteClients(created.clients.splice(0));
      await deletePosts(created.posts.splice(0));
    });

    test("a milestone without a title blocks the save with an error on its row", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const id = await insertClient(`E2E Timeline ${stamp}`, `e2e-timeline-${stamp}`);
      created.clients.push(id);
      await signIn(context);

      await page.goto(`/admin/clients/${id}/edit`);
      await page.getByRole("button", { name: "+ Add milestone" }).click();
      await page.getByRole("button", { name: "Save changes" }).click();

      const title = page.getByLabel("Milestone 1 title");
      await expect(page.getByText("Give this milestone a title, or remove it.")).toBeVisible();
      await expect(title).toBeFocused();
      await expect(title).toHaveAttribute("aria-invalid", "true");
      await expect(page).toHaveURL(new RegExp(`/admin/clients/${id}/edit$`));
      expect(await milestoneTitles(id)).toEqual([]);

      await title.fill("Discovery");
      await expect(page.getByText("Give this milestone a title, or remove it.")).toBeHidden();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Client updated")).toBeVisible();
      await expect(page).toHaveURL(/\/admin\/clients$/);
      expect(await milestoneTitles(id)).toEqual(["Discovery"]);
    });

    test("a timeline the server rejects is reported, and the save never says updated", async ({
      page,
      context,
      consoleProblems,
    }) => {
      const stamp = Date.now();
      const id = await insertClient(`E2E Rejected ${stamp}`, `e2e-rejected-${stamp}`);
      created.clients.push(id);
      await signIn(context);
      // The form never sends a blank title, so send one for it: the real server rejects the list.
      await page.route(`**/api/v1/clients/${id}/milestones`, (route) =>
        route.continue({
          postData: JSON.stringify([{ title: " ", description: "", sortOrder: 0 }]),
        }),
      );

      await page.goto(`/admin/clients/${id}/edit`);
      await page.getByRole("button", { name: "+ Add milestone" }).click();
      await page.getByLabel("Milestone 1 title").fill("Discovery");
      await page.getByRole("button", { name: "Save changes" }).click();

      await expect(
        page.getByText("The client details were saved, but the project timeline was not."),
      ).toBeVisible();
      await expect(page.getByText(/^Check this milestone:/)).toBeVisible();
      await expect(page.getByText("Client updated")).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`/admin/clients/${id}/edit$`));
      expect(await milestoneTitles(id)).toEqual([]);
      allowConsoleErrors(consoleProblems, failedWith(400));
    });

    test("a client slug another client has is a field error, and nothing is renamed", async ({
      page,
      context,
      consoleProblems,
    }) => {
      const stamp = Date.now();
      const taken = `e2e-taken-${stamp}`;
      created.clients.push(await insertClient(`E2E Taken ${stamp}`, taken));
      const id = await insertClient(`E2E Rename ${stamp}`, `e2e-rename-${stamp}`);
      created.clients.push(id);
      await signIn(context);

      await page.goto(`/admin/clients/${id}/edit`);
      const slug = page.getByLabel("Slug");
      await slug.fill(taken);
      await page.getByRole("button", { name: "Save changes" }).click();

      await expect(
        page.getByText("Another client already uses this slug. Choose a different one."),
      ).toBeVisible();
      await expect(slug).toBeFocused();
      await expect(slug).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText("Client updated")).toHaveCount(0);
      expect((await clientRow(id)).slug).toBe(`e2e-rename-${stamp}`);
      allowConsoleErrors(consoleProblems, failedWith(409));
    });

    test("an image address the API refuses is shown under its field, and Remove clears it", async ({
      page,
      context,
      consoleProblems,
    }) => {
      const stamp = Date.now();
      // A logo address from before uploads were the only way in. The API refuses it whether or
      // not logos are limited to this site's Blob store yet, so the form must say so on the field.
      const badLogo = "ftp://example.com/logo.png";
      const id = await insertClient(`E2E Logo ${stamp}`, `e2e-logo-${stamp}`, badLogo);
      created.clients.push(id);
      await signIn(context);

      await page.goto(`/admin/clients/${id}/edit`);
      // Nowhere to paste an image link: the address only comes from an upload.
      await expect(page.getByPlaceholder("Blob URL")).toHaveCount(0);
      await page.getByRole("button", { name: "Save changes" }).click();

      const logo = page.getByLabel("Logo", { exact: true });
      await expect(page.locator("#cf-logo-error")).toBeVisible();
      await expect(logo).toHaveAttribute("aria-invalid", "true");
      await expect(logo).toBeFocused();
      await expect(page.getByText("Client updated")).toHaveCount(0);

      await page.getByRole("button", { name: "Remove logo" }).click();
      await expect(page.locator("#cf-logo-error")).toHaveCount(0);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Client updated")).toBeVisible();
      expect((await clientRow(id)).logo_url).toBeNull();
      allowConsoleErrors(consoleProblems, failedWith(400));
      allowConsoleErrors(consoleProblems, badLogo);
    });

    test("a blog slug another post has is a field error instead of a silent -2", async ({
      page,
      context,
      consoleProblems,
    }) => {
      const stamp = Date.now();
      const taken = `e2e-taken-post-${stamp}`;
      created.posts.push(await insertPost(`E2E Taken post ${stamp}`, taken));
      const id = await insertPost(`E2E Renamed post ${stamp}`, `e2e-renamed-post-${stamp}`);
      created.posts.push(id);
      await signIn(context);

      await page.goto(`/admin/blog/${id}/edit`);
      const slug = page.getByLabel("Slug");
      // Typed key by key: the field must keep each hyphen as it is typed.
      await slug.clear();
      await slug.pressSequentially(taken);
      await expect(slug).toHaveValue(taken);
      await page.getByRole("button", { name: "Save post" }).click();

      await expect(
        page.getByText("Another post already uses this slug. Choose a different one."),
      ).toBeVisible();
      await expect(slug).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`/admin/blog/${id}/edit$`));
      expect(await postSlug(id)).toBe(`e2e-renamed-post-${stamp}`);
      allowConsoleErrors(consoleProblems, failedWith(409));
    });

    test("move up and down swap neighbours, even while every client has order 0", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Order ${stamp}`;
      for (const letter of ["A", "B", "C"]) {
        created.clients.push(
          await insertClient(`${tag} ${letter}`, `e2e-order-${stamp}-${letter.toLowerCase()}`),
        );
      }
      await signIn(context);

      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}`);
      const names = page.locator("tbody tr td:nth-child(2)");
      await expect(names).toHaveText([`${tag} A`, `${tag} B`, `${tag} C`]);

      // With the keyboard: focus stays on the moved row's button, so Enter can move it again.
      const cUp = page.getByRole("button", { name: `Move ${tag} C up`, exact: true });
      await cUp.focus();
      await page.keyboard.press("Enter");
      await expect(names).toHaveText([`${tag} A`, `${tag} C`, `${tag} B`]);
      await expect(cUp).toBeFocused();
      // Screen readers hear where it went.
      await expect(page.getByRole("status").filter({ hasText: "moved to place" })).toHaveText(
        `${tag} C moved to place 2.`,
      );
      await page.keyboard.press("Enter");
      await expect(names).toHaveText([`${tag} C`, `${tag} A`, `${tag} B`]);
      // At the top "Move up" is disabled, so focus moves to the same row's "Move down".
      await expect(
        page.getByRole("button", { name: `Move ${tag} C down`, exact: true }),
      ).toBeFocused();
      await page.getByRole("button", { name: `Move ${tag} A down`, exact: true }).click();
      await expect(names).toHaveText([`${tag} C`, `${tag} B`, `${tag} A`]);

      // The order is stored, so a reload (and the public list, which uses the same order) agrees.
      await page.reload();
      await expect(names).toHaveText([`${tag} C`, `${tag} B`, `${tag} A`]);

      // An admin who moves on to the search box straight after a move keeps the focus there
      // when the list updates, and none of their typing is lost.
      const search = page.getByPlaceholder("Search clients...");
      await page.getByRole("button", { name: `Move ${tag} A up`, exact: true }).click();
      await search.click();
      await page.keyboard.press("End");
      await page.keyboard.type("ab");
      await expect(names).toHaveText([`${tag} C`, `${tag} A`, `${tag} B`]);
      await page.keyboard.type("cd");
      await expect(search).toBeFocused();
      await expect(search).toHaveValue(`${tag}abcd`);
    });

    test("Tab to the row's other button while a move saves keeps focus there", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Tab ${stamp}`;
      for (const letter of ["A", "B", "C", "D"]) {
        created.clients.push(
          await insertClient(`${tag} ${letter}`, `e2e-tab-${stamp}-${letter.toLowerCase()}`),
        );
      }
      await signIn(context);
      // The refresh after a move is slowed, so the Tab always lands while the move is saving.
      await page.route("**/admin/clients**", async (route) => {
        if (route.request().headers()["rsc"]) await new Promise((r) => setTimeout(r, 400));
        await route.continue();
      });
      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}`);
      const names = page.locator("tbody tr td:nth-child(2)");
      await expect(names).toHaveText([`${tag} A`, `${tag} B`, `${tag} C`, `${tag} D`]);

      // C goes from third to second, so both its buttons stay enabled: focus must stay on the
      // "Move C down" the admin tabbed to, or a second Enter would move C up again.
      const cUp = page.getByRole("button", { name: `Move ${tag} C up`, exact: true });
      const cDown = page.getByRole("button", { name: `Move ${tag} C down`, exact: true });
      await cUp.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await expect(cDown).toBeFocused();
      await expect(names).toHaveText([`${tag} A`, `${tag} C`, `${tag} B`, `${tag} D`]);
      await expect(cDown).not.toHaveAttribute("aria-disabled");
      await page.waitForTimeout(300);
      await expect(cDown).toBeFocused();
    });

    test("two admins moving clients at the same moment both get their move", async ({
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Race ${stamp}`;
      const [a, b, c] = [
        await insertClient(`${tag} A`, `e2e-race-${stamp}-a`),
        await insertClient(`${tag} B`, `e2e-race-${stamp}-b`),
        await insertClient(`${tag} C`, `e2e-race-${stamp}-c`),
      ];
      created.clients.push(a!, b!, c!);
      await signIn(context);
      const move = (id: string, swapWith: string) =>
        context.request.post("/api/v1/clients/reorder", {
          headers: { origin: baseUrl },
          data: { id, swapWith },
        });

      // Both admins see A B C. One moves C up, the other moves B up, and both requests queue
      // behind a held row lock in that order, so the second runs right after the first commits.
      const release = await holdClientLock(a!);
      const first = move(c!, b!);
      await waitForLockWaiters(1);
      const second = move(b!, a!);
      await waitForLockWaiters(2);
      await release();

      expect((await first).status()).toBe(200);
      expect((await second).status()).toBe(200);
      // C up gives A C B; then B swaps with A in that order: B C A. Working from the order read
      // before the wait, the second request used to put C back (B A C).
      expect(await clientOrder(tag)).toEqual([`${tag} B`, `${tag} C`, `${tag} A`]);
    });

    test("a new client goes after every existing one, even after a reorder", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Last ${stamp}`;
      const a = await insertClient(`${tag} A`, `e2e-last-${stamp}-a`);
      const b = await insertClient(`${tag} B`, `e2e-last-${stamp}-b`);
      created.clients.push(a, b);
      // As the clients list numbers them after any move: 0, 1, 2...
      await setDisplayOrder(a, 0);
      await setDisplayOrder(b, 1);
      await signIn(context);

      await page.goto("/admin/clients/new");
      await expect(page.getByLabel("Place", { exact: true })).toHaveValue("");
      await expect(page.getByLabel("Place", { exact: true })).toHaveAttribute(
        "placeholder",
        "Last",
      );
      await page.getByLabel(/^Name/).fill(`${tag} C`);
      await page.getByLabel(/^Industry/).fill("Retail");
      await page.getByLabel(/^Tagline/).fill("A short line about the client.");
      await page.getByRole("button", { name: "Create client" }).click();
      await expect(page.getByText("Client created")).toBeVisible();
      const newId = await clientIdByName(`${tag} C`);
      if (newId) created.clients.push(newId);

      expect(await clientOrder(tag)).toEqual([`${tag} A`, `${tag} B`, `${tag} C`]);
      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}`);
      await expect(page.locator("tbody tr td:nth-child(2)")).toHaveText([
        `${tag} A`,
        `${tag} B`,
        `${tag} C`,
      ]);
    });

    test("a create and a move at the same moment still put the new client last", async ({
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Create race ${stamp}`;
      // Every client still at order 0, as before this change, so ties decide the order.
      const [a, b, c] = [
        await insertClient(`${tag} A`, `e2e-create-race-${stamp}-a`),
        await insertClient(`${tag} B`, `e2e-create-race-${stamp}-b`),
        await insertClient(`${tag} C`, `e2e-create-race-${stamp}-c`),
      ];
      created.clients.push(a!, b!, c!);
      await signIn(context);
      const headers = { origin: baseUrl };
      const slug = `e2e-create-race-${stamp}-new`;

      // The create waits on its slug in the middle of its transaction, after it has worked out
      // its place; the move is sent meanwhile. It must queue behind the create (the order lock)
      // instead of renumbering the list underneath it.
      const release = await holdClientSlug(slug);
      const create = context.request.post("/api/v1/clients", {
        headers,
        data: { name: `${tag} New`, slug, industry: "Retail", tagline: "A short line." },
      });
      await waitForLockWaiters(1);
      const move = context.request.post("/api/v1/clients/reorder", {
        headers,
        data: { id: c, swapWith: b },
      });
      await Promise.race([move, waitForLockWaiters(2)]);
      await release();

      expect((await create).status()).toBe(201);
      expect((await move).status()).toBe(200);
      const newId = await clientIdByName(`${tag} New`);
      if (newId) created.clients.push(newId);
      expect(await clientOrder(tag)).toEqual([`${tag} A`, `${tag} C`, `${tag} B`, `${tag} New`]);
    });

    test("a display order typed in the form moves the client to that place", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Typed ${stamp}`;
      const ids: string[] = [];
      for (const letter of ["A", "B", "C", "D"]) {
        ids.push(
          await insertClient(`${tag} ${letter}`, `e2e-typed-${stamp}-${letter.toLowerCase()}`),
        );
      }
      created.clients.push(...ids);
      // Numbered from 1 with gaps (the seed script starts at 1; deletes used to leave gaps): the
      // stored numbers are not the places.
      for (const [index, id] of ids.entries()) await setDisplayOrder(id, [1, 2, 5, 9][index]!);
      await signIn(context);

      // The table shows each client's place (1 first), not the stored number.
      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}`);
      await expect(page.locator("tbody tr td:nth-child(1) span")).toHaveText(["1", "2", "3", "4"]);

      await page.goto(`/admin/clients/${ids[3]}/edit`);
      const order = page.getByLabel("Place", { exact: true });
      await expect(order).toHaveValue("");
      await expect(order).toHaveAttribute("placeholder", "Currently 4");
      // The admin wants D where C (shown as 3) is.
      await order.fill("3");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Client updated")).toBeVisible();
      expect(await clientOrder(tag)).toEqual([`${tag} A`, `${tag} B`, `${tag} D`, `${tag} C`]);

      // A delete numbers the rest again, so no gap is left where B was (a middle client: after the
      // save above the numbers are 0 to 3, so deleting the first would leave no gap either way).
      const deleted = await context.request.delete(`/api/v1/clients/${ids[1]}`, {
        headers: { origin: baseUrl },
      });
      expect(deleted.status()).toBe(200);
      const left = await displayOrders(tag);
      expect(left).toEqual([left[0]!, left[0]! + 1, left[0]! + 2]);
    });

    test("the edge rows move across pages, and an emptied last page shows the one before", async ({
      page,
      context,
    }) => {
      const stamp = Date.now();
      const tag = `E2E Pages ${stamp}`;
      const name = (i: number) => `${tag} ${String(i).padStart(2, "0")}`;
      for (let i = 0; i < 21; i++) {
        const id = await insertClient(name(i), `e2e-pages-${stamp}-${i}`);
        created.clients.push(id);
        await setDisplayOrder(id, i);
      }
      await signIn(context);
      const names = page.locator("tbody tr td:nth-child(2)");

      const button = (i: number, direction: "up" | "down") =>
        page.getByRole("button", { name: `Move ${name(i)} ${direction}`, exact: true });

      // Page 1's last row moves down across the edge (swapping with page 2's only row): the list
      // goes to page 2, where the moved client now is, and keyboard focus follows it there (to
      // "Move up", as it is the last client and "Move down" is disabled).
      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}`);
      await expect(names).toHaveCount(20);
      await button(19, "down").focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/page=2/);
      await expect(names).toHaveText([name(19)]);
      await expect(button(19, "up")).toBeFocused();
      expect((await clientOrder(tag)).slice(-2)).toEqual([name(20), name(19)]);

      // And back up across the edge: page 1 again, focus on the same client's "Move up".
      await page.keyboard.press("Enter");
      await expect(page).not.toHaveURL(/page=2/);
      await expect(names).toHaveCount(20);
      await expect(names.last()).toHaveText(name(19));
      await expect(button(19, "up")).toBeFocused();
      expect((await clientOrder(tag)).slice(-2)).toEqual([name(19), name(20)]);

      // Deleting the only client on the last page shows the last page that still has clients,
      // not "No clients yet".
      await page.goto(`/admin/clients?q=${encodeURIComponent(tag)}&page=2`);
      await expect(names).toHaveText([name(20)]);
      page.once("dialog", (dialog) => void dialog.accept());
      await page.getByRole("button", { name: "Delete" }).click();
      await expect(page).not.toHaveURL(/page=2/);
      await expect(names).toHaveCount(20);
      await expect(page.getByText("No clients yet")).toHaveCount(0);
    });

    test("an edit page for a malformed id is a 404, not a server error", async ({
      page,
      context,
    }) => {
      await signIn(context);
      for (const path of ["/admin/clients/not-a-uuid/edit", "/admin/blog/not-a-uuid/edit"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      }
      // A page number out of range is read as page 1, not a failed query.
      await page.goto("/admin/clients?page=1e20");
      await expect(page.getByRole("heading", { name: "Clients", exact: true })).toBeVisible();
      await expect(page.getByText("Could not load clients")).toHaveCount(0);
    });
  });
});
