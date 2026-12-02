import Link from "next/link";
import { cn } from "@/lib/utils";

/** Server-rendered pagination that preserves the current query string. */
export function Pagination({
  page,
  pageCount,
  basePath,
  params,
  param = "page",
}: {
  page: number;
  pageCount: number;
  basePath: string;
  params: Record<string, string | string[] | undefined>;
  param?: string;
}) {
  if (pageCount <= 1) return null;
  const href = (p: number) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first) next.set(key, first);
    }
    next.set(param, String(p));
    return `${basePath}?${next.toString()}`;
  };
  const pages = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pageCount])]
    .filter(p => p >= 1 && p <= pageCount).sort((a,b) => a-b);
  return (
    <nav aria-label="الصفحات" className="mt-8 flex flex-wrap justify-center gap-2">
      {pages.map((p) => (
        <Link
          key={p}
          href={href(p)}
          aria-current={p === page ? "page" : undefined}
          className={cn(
            "tap flex h-11 min-w-11 items-center justify-center rounded-full text-sm font-bold",
            p === page ? "bg-primary text-white" : "bg-surface text-ink shadow-soft hover:bg-primary-light",
          )}
        >
          {p}
        </Link>
      ))}
    </nav>
  );
}
