import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The admin content API (/api/v1/blog and /api/v1/clients) with its services mocked: the checks
 * every route runs, the envelope it answers with, and how a taken slug is reported.
 */

// connection() needs a Next.js request scope; outside one, treat every handler as request-time.
vi.mock("next/server", () => ({ connection: async () => undefined }));
const nextCache = vi.hoisted(() => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/cache", () => nextCache);

const auth = vi.hoisted(() => ({ getAdmin: vi.fn() }));
vi.mock("@/features/admin/auth", () => auth);

const clients = vi.hoisted(() => ({
  CASE_STUDY_PAGES: "/(marketing)/clients/[slug]",
  CLIENTS_TAG: "clients",
  createClient: vi.fn(),
  deleteClient: vi.fn(),
  getClientById: vi.fn(),
  isSlugTaken: vi.fn(),
  slugify: (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  swapClientOrder: vi.fn(),
  uniqueSlug: vi.fn(),
  updateClient: vi.fn(),
  upsertMilestones: vi.fn(),
}));
vi.mock("@/features/clients/service", () => clients);

const blog = vi.hoisted(() => ({
  BLOG_TAG: "blog-posts",
  createPost: vi.fn(),
  deletePost: vi.fn(),
  getPostById: vi.fn(),
  isSlugTaken: vi.fn(),
  slugify: (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  uniqueSlug: vi.fn(),
  updatePost: vi.fn(),
}));
vi.mock("@/features/blog/service", () => blog);

const images = vi.hoisted(() => ({ deleteClientImage: vi.fn(), deleteBlogImage: vi.fn() }));
vi.mock("@/features/clients/blob", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deleteClientImage: images.deleteClientImage,
}));
vi.mock("@/features/blog/blob", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  deleteBlogImage: images.deleteBlogImage,
}));

const clientsRoute = await import("@/app/api/v1/clients/route");
const clientRoute = await import("@/app/api/v1/clients/[id]/route");
const milestonesRoute = await import("@/app/api/v1/clients/[id]/milestones/route");
const reorderRoute = await import("@/app/api/v1/clients/reorder/route");
const postsRoute = await import("@/app/api/v1/blog/route");
const postRoute = await import("@/app/api/v1/blog/[id]/route");
const { DrizzleQueryError } = await import("drizzle-orm/errors");
const { GENERIC_SERVER_MESSAGE } = await import("@/lib/errors");

const SITE = "http://localhost:3000";
const ID = "5b8f3e1a-6c2d-4a7b-9e0f-1d2c3b4a5e6f";
const OTHER_ID = "1a0155ee-2fa3-4e62-9c80-cb197bed85d3";

type Handler = (request: Request, context: { params: Promise<never> }) => Promise<Response>;

async function call(
  handler: unknown,
  {
    method,
    body,
    id,
    origin = SITE,
  }: { method: string; body?: unknown; id?: string; origin?: string },
) {
  const request = new Request(`${SITE}/api/v1/test`, {
    method,
    headers: { origin, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await (handler as Handler)(request, {
    params: Promise.resolve({ id }) as Promise<never>,
  });
  return { status: response.status, body: await response.json() };
}

const uniqueViolation = () =>
  new DrizzleQueryError(
    "update clients ...",
    [],
    Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" }),
  );

const existingClient = {
  id: ID,
  slug: "acme",
  status: "draft",
  logoUrl: null,
  coverImageUrl: null,
};
const existingPost = {
  id: ID,
  slug: "hello",
  status: "draft",
  tags: [],
  publishedAt: null,
  coverImageUrl: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  auth.getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
  clients.getClientById.mockResolvedValue(existingClient);
  clients.isSlugTaken.mockResolvedValue(false);
  clients.updateClient.mockImplementation(async (id, data) => ({ ...existingClient, ...data, id }));
  clients.createClient.mockImplementation(async (data) => ({ id: ID, ...data }));
  clients.uniqueSlug.mockImplementation(async (base: string) => base);
  blog.getPostById.mockResolvedValue(existingPost);
  blog.isSlugTaken.mockResolvedValue(false);
  blog.updatePost.mockImplementation(async (id, data) => ({ ...existingPost, ...data, id }));
  blog.createPost.mockImplementation(async (data) => ({ id: ID, ...data }));
  blog.uniqueSlug.mockImplementation(async (base: string) => base);
  // fail() logs server errors once; keep the test output clean.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("every admin content route", () => {
  const writes: [string, unknown, string, unknown?][] = [
    ["POST /clients", clientsRoute.POST, "POST", { name: "Acme" }],
    ["PUT /clients/:id", clientRoute.PUT, "PUT", { name: "Acme" }],
    ["DELETE /clients/:id", clientRoute.DELETE, "DELETE"],
    ["PUT /clients/:id/milestones", milestonesRoute.PUT, "PUT", []],
    ["POST /clients/reorder", reorderRoute.POST, "POST", { id: ID, swapWith: OTHER_ID }],
    ["POST /blog", postsRoute.POST, "POST", { title: "Hello" }],
    ["PATCH /blog/:id", postRoute.PATCH, "PATCH", { title: "Hello" }],
    ["DELETE /blog/:id", postRoute.DELETE, "DELETE"],
  ];

  it.each(writes)(
    "%s refuses another origin with a 403 envelope",
    async (_, handler, method, body) => {
      const response = await call(handler, {
        method,
        body,
        id: ID,
        origin: "https://evil.example",
      });
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    },
  );

  it.each(writes)(
    "%s refuses a visitor without a session with a 401",
    async (_, handler, method, body) => {
      auth.getAdmin.mockResolvedValue(null);
      const response = await call(handler, { method, body, id: ID });
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    },
  );

  const byId = writes.filter(([name]) => name.includes(":id"));
  it.each(byId)(
    "%s answers a malformed id with a 404 before any query",
    async (_, handler, method, body) => {
      const response = await call(handler, { method, body, id: "not-a-uuid" });
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      for (const fn of [
        clients.getClientById,
        clients.deleteClient,
        blog.getPostById,
        blog.deletePost,
      ]) {
        expect(fn).not.toHaveBeenCalled();
      }
    },
  );
});

describe("PUT /api/v1/clients/:id", () => {
  it("answers 409 on the slug field when another client has the slug, and writes nothing", async () => {
    clients.isSlugTaken.mockResolvedValue(true);
    const response = await call(clientRoute.PUT, {
      method: "PUT",
      id: ID,
      body: { slug: "taken" },
    });
    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: "CONFLICT",
      details: { fieldErrors: { slug: [expect.stringContaining("Another client")] } },
    });
    expect(clients.isSlugTaken).toHaveBeenCalledWith("taken", ID);
    expect(clients.updateClient).not.toHaveBeenCalled();
  });

  it("answers 409 when two saves race for the slug and the database refuses the second", async () => {
    clients.updateClient.mockRejectedValue(uniqueViolation());
    const response = await call(clientRoute.PUT, {
      method: "PUT",
      id: ID,
      body: { slug: "taken" },
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CONFLICT");
  });

  it("keeps the client's own slug without checking it", async () => {
    const response = await call(clientRoute.PUT, { method: "PUT", id: ID, body: { slug: "acme" } });
    expect(response.status).toBe(200);
    expect(clients.isSlugTaken).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ ok: true, data: { client: { id: ID, slug: "acme" } } });
  });

  it("answers a database failure with the generic 500 envelope, never the driver's message", async () => {
    clients.updateClient.mockRejectedValue(new Error('relation "clients" does not exist'));
    const response = await call(clientRoute.PUT, { method: "PUT", id: ID, body: { name: "Acme" } });
    expect(response.status).toBe(500);
    expect(response.body.error).toMatchObject({
      code: "INTERNAL",
      message: GENERIC_SERVER_MESSAGE,
    });
    expect(JSON.stringify(response.body)).not.toContain("relation");
  });

  it("answers a database failure outside the write (the lookup) the same way", async () => {
    clients.getClientById.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const response = await call(clientRoute.PUT, { method: "PUT", id: ID, body: { name: "Acme" } });
    expect(response.status).toBe(500);
    expect(response.body.ok).toBe(false);
  });

  it("answers 404 for a well-formed id that does not exist", async () => {
    clients.getClientById.mockResolvedValue(null);
    const response = await call(clientRoute.PUT, { method: "PUT", id: ID, body: { name: "Acme" } });
    expect(response.status).toBe(404);
  });
});

describe("POST /api/v1/clients", () => {
  it("answers 409 for a chosen slug another client has, rather than renaming it", async () => {
    clients.isSlugTaken.mockResolvedValue(true);
    const response = await call(clientsRoute.POST, {
      method: "POST",
      body: { name: "Acme", slug: "acme" },
    });
    expect(response.status).toBe(409);
    expect(clients.uniqueSlug).not.toHaveBeenCalled();
    expect(clients.createClient).not.toHaveBeenCalled();
  });

  it("makes a free slug from the name when none is sent", async () => {
    clients.uniqueSlug.mockResolvedValue("acme-2");
    const response = await call(clientsRoute.POST, { method: "POST", body: { name: "Acme" } });
    expect(response.status).toBe(201);
    expect(clients.uniqueSlug).toHaveBeenCalledWith("acme");
    expect(clients.createClient).toHaveBeenCalledWith(expect.objectContaining({ slug: "acme-2" }));
  });

  it("leaves the place to the service (last) when no display order is sent", async () => {
    const response = await call(clientsRoute.POST, { method: "POST", body: { name: "Acme" } });
    expect(response.status).toBe(201);
    expect(clients.createClient.mock.calls[0]![0].displayOrder).toBeUndefined();
  });

  it("passes a position the admin chose", async () => {
    await call(clientsRoute.POST, { method: "POST", body: { name: "Acme", displayOrder: 0 } });
    expect(clients.createClient).toHaveBeenCalledWith(expect.objectContaining({ displayOrder: 0 }));
  });

  it("takes the next free slug when a parallel create took the generated one", async () => {
    clients.uniqueSlug.mockResolvedValueOnce("acme").mockResolvedValueOnce("acme-2");
    clients.createClient
      .mockRejectedValueOnce(uniqueViolation())
      .mockImplementation(async (data) => ({ id: ID, ...data }));
    const response = await call(clientsRoute.POST, { method: "POST", body: { name: "Acme" } });
    expect(response.status).toBe(201);
    expect(response.body.data.client.slug).toBe("acme-2");
  });
});

describe("PUT /api/v1/clients/:id/milestones", () => {
  it("rejects a blank title with a 400 keyed by row, and replaces nothing", async () => {
    const response = await call(milestonesRoute.PUT, {
      method: "PUT",
      id: ID,
      body: [{ title: "Discovery" }, { title: "   " }],
    });
    expect(response.status).toBe(400);
    expect(Object.keys(response.body.error.details.fieldErrors)).toEqual(["1"]);
    expect(clients.upsertMilestones).not.toHaveBeenCalled();
  });

  it("answers 404 when the client is deleted between the lookup and the save", async () => {
    clients.upsertMilestones.mockRejectedValue(
      new DrizzleQueryError(
        "insert into client_milestones ...",
        [],
        Object.assign(new Error("violates foreign key constraint"), { code: "23503" }),
      ),
    );
    const response = await call(milestonesRoute.PUT, {
      method: "PUT",
      id: ID,
      body: [{ title: "Discovery" }],
    });
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("answers 404 when the client is deleted while the save waits for it", async () => {
    clients.upsertMilestones.mockResolvedValue(null);
    const response = await call(milestonesRoute.PUT, {
      method: "PUT",
      id: ID,
      body: [{ title: "Discovery" }],
    });
    expect(response.status).toBe(404);
  });

  it("replaces the timeline and answers with it", async () => {
    clients.upsertMilestones.mockResolvedValue([{ id: OTHER_ID, title: "Discovery" }]);
    const response = await call(milestonesRoute.PUT, {
      method: "PUT",
      id: ID,
      body: [{ title: "Discovery" }],
    });
    expect(response.status).toBe(200);
    expect(response.body.data.milestones).toHaveLength(1);
  });
});

describe("POST /api/v1/clients/reorder", () => {
  const published = { id: ID, slug: "acme", status: "published" };
  const draft = { id: OTHER_ID, slug: "beta", status: "draft" };

  it("swaps the two clients and refreshes the public pages when one is published", async () => {
    clients.swapClientOrder.mockResolvedValue([published, draft]);
    const response = await call(reorderRoute.POST, {
      method: "POST",
      body: { id: ID, swapWith: OTHER_ID },
    });
    expect(response.status).toBe(200);
    expect(clients.swapClientOrder).toHaveBeenCalledWith(ID, OTHER_ID);
    expect(nextCache.revalidateTag).toHaveBeenCalledWith("clients", { expire: 0 });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith("/clients");
    // The case study pages are in the (marketing) route group, which the pattern must name.
    expect(nextCache.revalidatePath).toHaveBeenCalledWith("/(marketing)/clients/[slug]", "page");
  });

  it("leaves the public cache alone when both are drafts", async () => {
    clients.swapClientOrder.mockResolvedValue([draft, { ...draft, id: ID }]);
    await call(reorderRoute.POST, { method: "POST", body: { id: ID, swapWith: OTHER_ID } });
    expect(nextCache.revalidateTag).not.toHaveBeenCalled();
  });

  it("answers 404 when either client is gone, and 400 for a malformed or self swap", async () => {
    clients.swapClientOrder.mockResolvedValue(null);
    const gone = await call(reorderRoute.POST, {
      method: "POST",
      body: { id: ID, swapWith: OTHER_ID },
    });
    expect(gone.status).toBe(404);
    for (const body of [{ id: ID }, { id: "x", swapWith: OTHER_ID }, { id: ID, swapWith: ID }]) {
      expect((await call(reorderRoute.POST, { method: "POST", body })).status).toBe(400);
    }
  });
});

describe("PATCH /api/v1/blog/:id", () => {
  it("answers 409 for a slug another post has instead of renaming it to -2", async () => {
    blog.isSlugTaken.mockResolvedValue(true);
    const response = await call(postRoute.PATCH, {
      method: "PATCH",
      id: ID,
      body: { slug: "taken" },
    });
    expect(response.status).toBe(409);
    expect(response.body.error.details.fieldErrors.slug[0]).toContain("Another post");
    expect(blog.updatePost).not.toHaveBeenCalled();
  });

  it("keeps the existing slug when none is sent", async () => {
    const response = await call(postRoute.PATCH, {
      method: "PATCH",
      id: ID,
      body: { title: "New" },
    });
    expect(response.status).toBe(200);
    expect(blog.isSlugTaken).not.toHaveBeenCalled();
    expect(blog.updatePost).toHaveBeenCalledWith(ID, expect.objectContaining({ slug: "hello" }));
  });

  it("answers 409 when the database refuses a raced slug", async () => {
    blog.updatePost.mockRejectedValue(uniqueViolation());
    const response = await call(postRoute.PATCH, {
      method: "PATCH",
      id: ID,
      body: { slug: "new" },
    });
    expect(response.status).toBe(409);
  });
});

describe("POST /api/v1/blog", () => {
  it("answers 409 for a chosen slug another post has", async () => {
    blog.isSlugTaken.mockResolvedValue(true);
    const response = await call(postsRoute.POST, {
      method: "POST",
      body: { title: "Hello", slug: "hello" },
    });
    expect(response.status).toBe(409);
    expect(blog.createPost).not.toHaveBeenCalled();
  });

  it("makes a free slug from the title when none is sent", async () => {
    const response = await call(postsRoute.POST, { method: "POST", body: { title: "Hello" } });
    expect(response.status).toBe(201);
    expect(blog.uniqueSlug).toHaveBeenCalledWith("hello");
    expect(response.body).toMatchObject({ ok: true, data: { post: { slug: "hello" } } });
  });
});

describe("DELETE routes", () => {
  it("answers 404 for a client or post that is already gone", async () => {
    clients.deleteClient.mockResolvedValue(null);
    blog.deletePost.mockResolvedValue(null);
    expect((await call(clientRoute.DELETE, { method: "DELETE", id: ID })).status).toBe(404);
    expect((await call(postRoute.DELETE, { method: "DELETE", id: ID })).status).toBe(404);
  });

  it("deletes the client, then its images", async () => {
    clients.deleteClient.mockResolvedValue({ ...existingClient, logoUrl: "https://x/logo.png" });
    const response = await call(clientRoute.DELETE, { method: "DELETE", id: ID });
    expect(response.body).toEqual({ ok: true, data: { deleted: true } });
    expect(images.deleteClientImage).toHaveBeenCalledWith("https://x/logo.png");
  });
});
