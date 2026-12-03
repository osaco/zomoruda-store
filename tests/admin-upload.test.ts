import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { session, upload, put } = vi.hoisted(() => ({ session: vi.fn(), upload: vi.fn(), put: vi.fn() }));
vi.mock("@/features/auth/session", () => ({ getActiveSession: session }));
vi.mock("@/lib/env", () => ({ isSupabaseConfigured: true }));
vi.mock("@/lib/rate-limit", () => ({ getRequestIp: async () => "local", isRateLimited: async () => false }));
vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ upload, getPublicUrl: (path: string) => ({ data: { publicUrl: path } }) }) } }),
}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: { CATALOG_MEDIA: { put } } }) }));
import { POST } from "@/app/api/admin/upload/route";

function request() {
  const data = new FormData();
  for (const name of ["small", "medium", "file"]) {
    data.set(name, new File(["RIFFxxxxWEBPimage"], "fixture.webp", { type: "image/webp" }));
  }
  return new Request("http://localhost/api/admin/upload", { method: "POST", body: data });
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("CATALOG_MEDIA_ORIGIN", ""); });
afterEach(() => vi.unstubAllEnvs());
it("denies anonymous and staff uploads", async () => {
  session.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: "staff" });
  expect((await POST(request())).status).toBe(401);
  expect((await POST(request())).status).toBe(403);
  expect(upload).not.toHaveBeenCalled();
});
it("publishes a versioned URL after saving all three variants", async () => {
  session.mockResolvedValue({ role: "admin" }); upload.mockResolvedValue({ error: null });
  const res = await POST(request());
  expect(res.status).toBe(200);
  const { url } = await res.json();
  expect(upload.mock.calls.map(([key]) => key)).toEqual(["small", "medium", "large"].map(size => url.replace("large.webp", size + ".webp")));
});
it("does not publish a partial group", async () => {
  session.mockResolvedValue({ role: "admin" }); upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error() });
  expect((await (await POST(request())).json()).ok).toBe(false);
  expect(upload).toHaveBeenCalledTimes(2);
});

it("writes public variants to R2 when the merchant enables its media origin", async () => {
  vi.stubEnv("CATALOG_MEDIA_ORIGIN", "https://media.example");
  session.mockResolvedValue({ role: "admin" });
  const res = await POST(request());
  expect(res.status).toBe(200);
  const { url } = await res.json();
  const root = new URL(url);
  expect(root.origin).toBe("https://media.example");
  expect(put.mock.calls.map(([key]) => key)).toEqual(["small", "medium", "large"].map(size => root.pathname.slice(1).replace("large.webp", size + ".webp")));
  expect(upload).not.toHaveBeenCalled();
});

it("rejects a malformed runtime media origin without writing files", async () => {
  vi.stubEnv("CATALOG_MEDIA_ORIGIN", "https://media.example/legacy");
  session.mockResolvedValue({ role: "admin" });
  expect((await POST(request())).status).toBe(503);
  expect(put).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});
